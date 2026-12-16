import asyncio
import json
import sqlite3
from contextlib import closing
from pathlib import Path


async def profile(player, **params):
    response = await player.client.post('/api/profile', json={'token': player.token, **params})
    assert response.status == 200, response.text
    return response.json()


def archive(db, finished_at, *results):
    # Reserve a real room id so later games in this shared test DB cannot reuse it.
    game_id = db.execute('INSERT INTO games(host_user_id) VALUES (?)', (results[0][0],)).lastrowid
    db.execute(
        'INSERT INTO completed_games(game_id, finished_at, player_count, board_width, board_height) '
        'VALUES (?, ?, ?, 15, 15)', (game_id, finished_at, len(results)),
    )
    db.executemany(
        'INSERT INTO completed_game_players(game_id, user_id, score, place, outcome) VALUES (?, ?, ?, ?, ?)',
        [(game_id, *result) for result in results],
    )
    db.execute('DELETE FROM games WHERE id = ?', (game_id,))
    return game_id


async def test_empty_profile_and_authentication(player, users_db):
    for body in ({}, {'token': 'unknown'}):
        response = await player.client.post('/api/profile', json=body)
        assert (response.status, response.text) == (400, 'invalid token from user')

    with closing(sqlite3.connect(users_db)) as db:
        uid, created = db.execute(
            'SELECT id, created_at FROM users WHERE username = ?', (player.nick,),
        ).fetchone()
    assert await profile(player) == {
        'user': {'id': uid, 'nick': player.nick, 'created_at': created.replace(' ', 'T') + 'Z'},
        'statistics': {
            'games_played': 0, 'wins': 0, 'losses': 0, 'draws': 0, 'win_rate': 0,
            'average_score': 0, 'best_score': 0, 'total_points': 0,
        },
        'recent_games': [], 'has_more': False,
    }


async def test_profile_counts_only_own_games_and_hides_foreign_cursors(player, register_player, users_db):
    second, third = await register_player(), await register_player()
    a, b, c = [(await profile(actor))['user']['id'] for actor in (player, second, third)]
    with closing(sqlite3.connect(users_db)) as db, db:
        db.execute('PRAGMA foreign_keys = ON')
        lost = archive(db, '2026-03-01 10:00:00', (a, 0, 2, 'loss'), (b, 5, 1, 'win'))
        won = archive(db, '2026-03-02 10:00:00', (a, 10, 1, 'win'), (c, 2, 2, 'loss'))
        drawn = archive(db, '2026-03-03 10:00:00', (a, 7, 1, 'draw'), (b, 7, 1, 'draw'), (c, 1, 3, 'loss'))
        foreign = archive(db, '2026-03-04 10:00:00', (b, 90, 1, 'win'), (c, 80, 2, 'loss'))

    data = await profile(player)
    assert data['statistics'] == {
        'games_played': 3, 'wins': 1, 'losses': 1, 'draws': 1, 'win_rate': 33.33,
        'average_score': 5.67, 'best_score': 10, 'total_points': 17,
    }
    assert [row['game_id'] for row in data['recent_games']] == [drawn, won, lost]
    assert data['recent_games'][0] == {
        'game_id': drawn, 'finished_at': '2026-03-03T10:00:00Z',
        'score': 7, 'place': 1, 'outcome': 'draw',
        'opponents': [{'nick': second.nick, 'score': 7}, {'nick': third.nick, 'score': 1}],
    }
    assert data['has_more'] is False
    for cursor in (foreign, foreign + 1, 0, -1, None, False, '1', 1.5):
        response = await player.client.post('/api/profile', json={
            'token': player.token, 'before_game_id': cursor,
        })
        assert (response.status, response.text) == (400, 'Invalid history cursor')


async def test_profile_paginates_by_finish_time_then_game_id(player, register_player, users_db):
    guest = await register_player()
    a, b = [(await profile(actor))['user']['id'] for actor in (player, guest)]
    results = [(a, 5, 1, 'win'), (b, 1, 2, 'loss')]
    with closing(sqlite3.connect(users_db)) as db, db:
        ids = [archive(db, '2026-01-02 10:00:00', *results) for _ in range(11)]
        # A room created later may have finished earlier.
        oldest = archive(db, '2026-01-01 10:00:00', *results)

    first = await profile(player)
    assert first['statistics']['games_played'] == 12
    assert [row['game_id'] for row in first['recent_games']] == ids[1:][::-1]
    assert first['has_more'] is True
    second = await profile(player, before_game_id=ids[1])
    assert second['statistics'] == first['statistics']
    assert [row['game_id'] for row in second['recent_games']] == [ids[0], oldest]
    assert second['has_more'] is False


async def receive(ws):
    return json.loads(await asyncio.wait_for(ws.recv(), timeout=5))


async def test_forced_end_and_replacement_are_unranked(player, register_player, websocket_client):
    guest = await register_player()
    lobby = await player.game('create')
    await player.game('end', game_id=lobby)
    assert (await profile(player))['recent_games'] == []

    async def finish(game_id):
        return await player.client.post('/game', json={
            'token': player.token, 'action': 'end', 'game_id': game_id,
        })

    games = []
    for mode in ('replace', 'end'):
        game_id = await player.game('create')
        games.append(game_id)
        await guest.game('join', game_id=game_id)
        await player.game('start', game_id=game_id)
        async with websocket_client.get('ws') as ws:
            await guest.connect(ws, game_id)
            initial = await receive(ws)
            await guest.game('end', game_id=game_id, error='User is not host')
            if mode == 'replace':
                await player.game('create')
            else:
                responses = await asyncio.gather(finish(game_id), finish(game_id))
                assert sorted(r.status for r in responses) == [200, 400]
            final = await receive(ws)
            assert final['ongoing'] is False
            assert final['private'] == {'user_id': initial['public']['players'][1]['id']}
            assert final['result']['reason'] == 'force_ended'
            assert [p['outcome'] for p in final['result']['players']] == ['force_ended'] * 2
            assert all(p['place'] is None for p in final['result']['players'])

    for actor in (player, guest):
        data = await profile(actor)
        assert not any(data['statistics'].values())
        assert [row['game_id'] for row in data['recent_games']] == games[::-1]
        for row in data['recent_games']:
            assert row['outcome'] == row['reason'] == 'force_ended' and row['place'] is None


async def test_one_round_of_passes_draw_then_surrender(player, register_player, websocket_client):
    guest = await register_player()
    for reason in ('passes', 'last_player'):
        game_id = await player.game('create')
        await guest.game('join', game_id=game_id)
        await player.game('start', game_id=game_id)
        async with websocket_client.get('ws') as host, websocket_client.get('ws') as other:
            await player.connect(host, game_id)
            await guest.connect(other, game_id)
            for socket in (host, other):
                assert (await receive(socket))['ongoing']
            if reason == 'passes':
                await host.send(json.dumps({'action': 'pass'}))
                for receiver in (host, other):
                    snapshot = await receive(receiver)
                    assert snapshot['ongoing']
                    assert [p['passes'] for p in snapshot['public']['players']] == [1, 0]
                await other.send(json.dumps({'action': 'pass'}))
            else:
                await other.send(json.dumps({'action': 'surrender'}))
            a, b = await receive(host), await receive(other)
            assert not a['ongoing'] and not b['ongoing']
            assert a['result'] == b['result']
            assert a['result']['reason'] == reason
            outcomes = ['draw', 'draw'] if reason == 'passes' else ['win', 'loss']
            assert [p['outcome'] for p in a['result']['players']] == outcomes
        assert await player.rooms() == []
        await guest.game('join', game_id=game_id, error='Game is no longer available')
        await player.game('end', game_id=game_id, error='User is not host')

    for actor in (player, guest):
        data = await profile(actor)
        stats = data['statistics']
        assert (stats['games_played'], stats['draws']) == (2, 1)
        assert stats['win_rate'] == (50 if actor is player else 0)
        assert (stats['wins'], stats['losses']) == ((1, 0) if actor is player else (0, 1))
        last, draw = data['recent_games']
        assert last['reason'] == 'last_player' and draw['reason'] == 'passes'
        assert last.get('surrendered', False) == (actor is guest)
        assert last['opponents'][0].get('surrendered', False) == (actor is player)


async def test_final_pass_can_be_retried_after_archive_failure(player, register_player, websocket_client, users_db):
    guest = await register_player()
    game_id = await player.game('create')
    await guest.game('join', game_id=game_id)
    await player.game('start', game_id=game_id)
    async with websocket_client.get('ws') as host, websocket_client.get('ws') as other:
        await player.connect(host, game_id)
        await receive(host)
        await guest.connect(other, game_id)
        await receive(other)
        await host.send(json.dumps({'action': 'pass'}))
        await receive(host)
        before = await receive(other)
        with closing(sqlite3.connect(users_db)) as db:
            db.executescript(f"""
                CREATE TRIGGER reject_passes BEFORE INSERT ON completed_games
                WHEN NEW.game_id = {game_id}
                BEGIN SELECT RAISE(ABORT, 'archive unavailable'); END;
            """)
            try:
                await other.send(json.dumps({'action': 'pass'}))
                assert await receive(other) == {'error': 'Could not save result'}
                await other.send(json.dumps({'action': 'state'}))
                assert await receive(other) == before
            finally:
                db.execute('DROP TRIGGER reject_passes')
        await other.send(json.dumps({'action': 'pass'}))
        for socket in (host, other):
            assert (await receive(socket))['result']['reason'] == 'passes'
    assert (await profile(player))['statistics']['draws'] == 1


async def test_surrender_skips_seat_and_preserves_active_draft(player, register_player, websocket_client):
    guest, third = await register_player(), await register_player()
    game_id = await player.game('create', player_count=3)
    for actor in (guest, third):
        await actor.game('join', game_id=game_id)
    await player.game('start', game_id=game_id)
    async with websocket_client.get('ws') as host, websocket_client.get('ws') as other:
        await player.connect(host, game_id)
        hand = (await receive(host))['private']['hand']
        await guest.connect(other, game_id)
        await receive(other)
        tile = next(t for t in hand if t != '*')
        await host.send(json.dumps({'action': 'place', 'letters': tile, 'coordinates': [[7, 7]]}))
        assert await receive(host) == {'error': 'No word formed'}
        await other.send(json.dumps({'action': 'surrender'}))
        current, spectator = await receive(host), await receive(other)
        assert current['private']['pending_tiles'] == [{'x': 7, 'y': 7, 'letter': tile}]
        assert 'pending_tiles' not in spectator['private']
        assert 'pending_tiles' not in spectator['public']
        assert current['public']['players'][1]['surrendered']
        await other.send(json.dumps({'action': 'surrender'}))
        assert await receive(other) == {'error': 'Already surrendered'}
        await host.send(json.dumps({'action': 'pass'}))
        assert (await receive(host))['public']['current_player'] == 2
        assert (await receive(other))['public']['current_player'] == 2
        await other.send(json.dumps({'action': 'pass'}))
        assert await receive(other) == {'error': 'Not your move'}
        await host.send(json.dumps({'action': 'surrender'}))
        assert (await receive(host))['result']['reason'] == 'last_player'
        assert (await receive(other))['result']['players'][2]['outcome'] == 'win'
    assert (await profile(third))['statistics']['wins'] == 1
    assert (await profile(guest))['statistics']['losses'] == 1


async def test_finish_is_atomic_and_counts_offline_players_once(player, register_player, websocket_client, users_db):
    guest = await register_player()
    game_id = await player.game('create', hand_size=65, prices=[[0], [0]])
    await guest.game('join', game_id=game_id)
    await player.game('start', game_id=game_id)

    # With one tile left in the bag, at least two jokers were dealt.
    # One hand can always spell ПО, a word in the fixture dictionary.
    winner, loser = player, guest
    async with websocket_client.get('ws') as ws:
        await player.connect(ws, game_id)
        hand = (await receive(ws))['private']['hand']
        if sum(letter not in hand for letter in 'ПО') > hand.count('*'):
            await ws.send(json.dumps({'action': 'pass'}))
            await receive(ws)
            winner, loser = guest, player
    async with websocket_client.get('ws') as ws:
        await winner.connect(ws, game_id)
        await receive(ws)
        await ws.send(json.dumps({'action': 'place', 'letters': 'ПО', 'coordinates': [[0, 0], [1, 0]]}))
        preview = await receive(ws)
        assert preview['private']['pending_score'] == 3
        assert preview['public']['last_move_tiles'] == []
        # Reject the final write after one seat was saved. The same pending
        # word must still be submittable and credit both players exactly once.
        with closing(sqlite3.connect(users_db)) as db:
            db.executescript(f"""
                CREATE TRIGGER reject_second_score BEFORE INSERT ON completed_game_players
                WHEN NEW.game_id = {game_id} AND NEW.place = 2
                BEGIN SELECT RAISE(ABORT, 'archive unavailable'); END;
            """)
            try:
                await ws.send(json.dumps({'action': 'submit'}))
                assert await receive(ws) == {'error': 'Could not save result'}
                assert [room['game_id'] for room in await player.rooms()] == [game_id]
                assert not db.execute('SELECT 1 FROM completed_games WHERE game_id = ?', (game_id,)).fetchall()
                await ws.send(json.dumps({'action': 'state'}))
                assert await receive(ws) == preview
            finally:
                db.execute('DROP TRIGGER reject_second_score')
        await ws.send(json.dumps({'action': 'submit'}))
        final = await receive(ws)
        assert final['result']['reason'] == 'empty_bag'
        assert final['public']['last_move_tiles'] == preview['private']['pending_tiles']
        assert sum(p['score'] for p in final['result']['players']) == 3
    assert await player.rooms() == []
    await player.game('end', game_id=game_id, error='User is not host')
    for actor, other, score, outcome in ((winner, loser, 3, 'win'), (loser, winner, 0, 'loss')):
        data = await profile(actor)
        assert data['statistics']['games_played'] == 1
        result, = data['recent_games']
        assert (result['game_id'], result['score'], result['outcome']) == (game_id, score, outcome)
        assert result['opponents'] == [{'nick': other.nick, 'score': 3 - score}]


def test_archive_upgrade_preserves_accounts_and_survives_room_deletion(tmp_path):
    schema = (Path(__file__).resolve().parents[1] / 'sqlite/users_1.sql').read_text()
    path = tmp_path / 'upgrade.db'
    with closing(sqlite3.connect(path)) as db:
        db.executescript(schema)
        db.executescript("""
            DROP TABLE completed_game_players;
            DROP TABLE completed_games;
            INSERT INTO users (username, email) VALUES ('old', 'old@example.com'), ('guest', 'guest@example.com');
        """)
        db.executescript(schema)
        game_id = archive(db, '2026-03-01 10:00:00', (1, 4, 1, 'win'), (2, 3, 2, 'loss'))
        db.commit()
    with closing(sqlite3.connect(path)) as db:
        db.executescript(schema)
        assert db.execute(
            'SELECT username, score FROM completed_game_players JOIN users ON user_id = users.id '
            'WHERE game_id = ? ORDER BY place', (game_id,),
        ).fetchall() == [('old', 4), ('guest', 3)]
        assert not db.execute('PRAGMA foreign_key_check').fetchall()


def test_migration_preserves_ranked_history_and_accepts_unranked_results(tmp_path):
    sql = Path(__file__).resolve().parents[1] / 'sqlite'
    with closing(sqlite3.connect(tmp_path / 'old.db')) as db:
        db.executescript("""
            CREATE TABLE users(id INTEGER PRIMARY KEY);
            INSERT INTO users VALUES (1), (2);
            CREATE TABLE completed_games(game_id INTEGER PRIMARY KEY);
            CREATE TABLE completed_game_players(
                game_id INTEGER, user_id INTEGER, score INTEGER, place INTEGER NOT NULL,
                outcome TEXT NOT NULL CHECK(outcome IN ('win', 'loss', 'draw')),
                PRIMARY KEY(game_id, user_id)
            );
            CREATE INDEX idx_completed_game_players_user ON completed_game_players(user_id, game_id);
            INSERT INTO completed_games VALUES (10);
            INSERT INTO completed_game_players VALUES (10,1,7,1,'win'), (10,2,2,2,'loss');
        """)
        db.executescript((sql / 'migrate_game_endings.sql').read_text())
        db.execute("INSERT INTO completed_games VALUES (11, 'force_ended')")
        db.execute("INSERT INTO completed_game_players VALUES (11,1,9,NULL,'force_ended',0)")
        assert db.execute('SELECT game_id, score, place, outcome, surrendered FROM completed_game_players '
                          'WHERE user_id = 1 ORDER BY game_id').fetchall() == [
            (10, 7, 1, 'win', 0), (11, 9, None, 'force_ended', 0),
        ]
        assert not db.execute('PRAGMA foreign_key_check').fetchall()
