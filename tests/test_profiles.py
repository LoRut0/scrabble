import asyncio
import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest


async def test_profile_defaults_edit_and_rename_across_sessions(player, users_db):
    field = await player.game('create-helper-field')
    default = {'profile_id': 0, 'name': 'Default', 'hand_size': 7, 'joker_scoring': 1, 'player_count': 2, **field}
    initial = {'profiles': [default], 'favorite_profile_id': 0}
    assert await player.game('list-profiles') == initial

    result = await player.game('save-profile', name='  Мой профиль  ')
    profile_id = result['saved_profile_id']
    assert profile_id > 0
    profile = {**default, 'profile_id': profile_id, 'name': 'Мой профиль'}
    assert result == {
        'profiles': [default, profile], 'saved_profile_id': profile_id, 'favorite_profile_id': 0,
    }
    await player.game('favorite-profile', profile_id=profile_id)

    resized = await player.game('save-profile', profile_id=profile_id, name='Мой профиль', hand_size=12)
    assert resized['profiles'] == [default, {**profile, 'hand_size': 12}]
    changed = await player.game('save-profile', profile_id=profile_id, name='Мой профиль', joker_scoring=2)
    assert changed['profiles'] == [default, {**profile, 'hand_size': 12, 'joker_scoring': 2}]
    expanded = await player.game('save-profile', profile_id=profile_id, name='Мой профиль', player_count=4)
    rules = {'hand_size': 12, 'joker_scoring': 2, 'player_count': 4}
    assert expanded['profiles'] == [default, {**profile, **rules}]

    # Setting just one dimension rebuilds the layout from the standard template.
    template = await player.game('create-helper-field', width=3)
    updated = await player.game('save-profile', profile_id=profile_id, name='Узкое', width=3)
    assert updated['profiles'] == [
        default, {'profile_id': profile_id, 'name': 'Узкое', **rules, **template},
    ]

    custom = {'width': 2, 'height': 1, 'prices': [[3], [4]], **rules}
    await player.game('save-profile', profile_id=profile_id, name='Узкое', prices=custom['prices'])
    renamed = await player.game('save-profile', profile_id=profile_id, name='Дуэль')
    expected = {
        'profiles': [default, {'profile_id': profile_id, 'name': 'Дуэль', **custom}],
        'favorite_profile_id': profile_id,
    }
    assert renamed == {**expected, 'saved_profile_id': profile_id}

    with closing(sqlite3.connect(users_db)) as db:
        rows = db.execute(
            'SELECT p.id, p.name, p.field_json, p.is_favorite FROM game_profiles p '
            'JOIN users u ON u.id = p.user_id WHERE u.username = ?', (player.nick,),
        ).fetchall()
    assert len(rows) == 1
    saved_id, name, layout, favorite = rows[0]
    assert (saved_id, name, json.loads(layout), favorite) == (profile_id, 'Дуэль', custom, 1)

    await player.login()
    assert await player.game('list-profiles') == expected
    assert await player.game('delete-profile', profile_id=profile_id) == initial
    assert await player.game('list-profiles') == initial


async def test_legacy_profile_defaults_to_seven_and_keeps_custom_board(player, users_db):
    field = {'width': 2, 'height': 1, 'prices': [[2], [4]]}
    with closing(sqlite3.connect(users_db)) as db:
        profile_id = db.execute(
            'INSERT INTO game_profiles (user_id, name, field_json) '
            'SELECT id, ?, ? FROM users WHERE username = ?',
            ('Мини', json.dumps(field), player.nick),
        ).lastrowid
        db.commit()

    profile = {'profile_id': profile_id, 'name': 'Мини'}
    listed = await player.game('list-profiles')
    assert listed['profiles'][1] == {**profile, **field, 'hand_size': 7, 'joker_scoring': 1, 'player_count': 2}
    await player.game('create', profile_id=profile_id)
    assert (await player.rooms())[0]['hand_size'] == 7
    assert (await player.rooms())[0]['joker_scoring'] == 1
    assert (await player.rooms())[0]['player_count'] == 2
    edited = await player.game('save-profile', **profile, hand_size=2)
    assert edited['profiles'][1] == {**listed['profiles'][1], 'hand_size': 2}


async def test_profile_checks_the_combined_deal_on_partial_edits(player):
    saved = await player.game('save-profile', name='Партия', hand_size=65)
    profile = {'profile_id': saved['saved_profile_id'], 'name': 'Партия'}
    await player.game('save-profile', **profile, player_count=3, error='Not enough tiles for all players')
    assert (await player.game('list-profiles'))['profiles'] == saved['profiles']

    changed = await player.game('save-profile', **profile, player_count=6, hand_size=21)
    await player.game('save-profile', **profile, hand_size=22, error='Not enough tiles for all players')
    assert (await player.game('list-profiles'))['profiles'] == changed['profiles']


async def test_concurrent_profile_edits_cannot_overdraw_bag(player, service_client):
    saved = await player.game('save-profile', name='Партия')
    edit = {'token': player.token, 'action': 'save-profile', 'profile_id': saved['saved_profile_id'], 'name': 'Партия'}
    results = await asyncio.gather(
        service_client.post('/game', json={**edit, 'player_count': 6}),
        service_client.post('/game', json={**edit, 'hand_size': 65}),
    )
    success, rejected = sorted(results, key=lambda response: response.status)
    assert success.status == 200
    assert (rejected.status, rejected.text) == (400, 'Not enough tiles for all players')
    profile = (await player.game('list-profiles'))['profiles'][1]
    assert (profile['player_count'], profile['hand_size']) in [(6, 7), (2, 65)]


async def test_favorite_can_be_switched_cleared_or_deleted(player):
    first = (await player.game('save-profile', name='А'))['saved_profile_id']
    second = (await player.game('save-profile', name='Б'))['saved_profile_id']
    profiles = (await player.game('list-profiles'))['profiles']
    for profile_id in (first, first, second, 0, second):
        result = await player.game('favorite-profile', profile_id=profile_id)
        assert result == {'profiles': profiles, 'favorite_profile_id': profile_id}
        assert await player.game('list-profiles') == result

    deleted = await player.game('delete-profile', profile_id=first)
    assert deleted['favorite_profile_id'] == second
    assert [p['profile_id'] for p in deleted['profiles']] == [0, second]
    await player.game('favorite-profile', profile_id=first, error='Profile not found')
    assert await player.game('list-profiles') == deleted
    assert await player.game('delete-profile', profile_id=second) == {
        'profiles': profiles[:1], 'favorite_profile_id': 0,
    }


async def test_profile_names_are_trimmed_and_unique_per_player(player):
    name = 'я' * 39 + '🎲'
    saved = await player.game('save-profile', name='\u00a0' + name + '\u3000')
    assert saved['profiles'][1]['name'] == name
    other = await player.game('save-profile', name='Я')
    for invalid in [None, 42, '', ' \t\u00a0', ' DeFaUlt ', 'а\nб', 'а\x7fб', 'а\x85б', name + 'а']:
        await player.game('save-profile', name=invalid, error='Invalid profile name')
    await player.game('save-profile', error='Invalid profile name')
    for options in ({}, {'profile_id': other['saved_profile_id']}):
        await player.game('save-profile', name=' ' + name, **options, error='Profile name already exists')
    assert (await player.game('list-profiles'))['profiles'] == other['profiles']


async def test_invalid_ids_and_conflicting_settings_do_not_replace_room(player):
    saved = await player.game('save-profile', name='Мини', prices=[[4]])
    profile_id = saved['saved_profile_id']
    game_id = await player.game('create', profile_id=profile_id)
    for action in ('favorite-profile', 'delete-profile'):
        await player.game(action, error='Invalid profile id')
    for action in ('save-profile', 'delete-profile', 'favorite-profile', 'create'):
        params = {'name': 'Новое'} if action == 'save-profile' else {}
        for invalid in (None, False, -1, 1.5, '0', 2**63):
            await player.game(action, profile_id=invalid, **params, error='Invalid profile id')
        if action in ('save-profile', 'delete-profile'):
            await player.game(action, profile_id=0, **params, error='Default profile is read-only')
    for selected in (0, profile_id):
        for field in ({'width': 1}, {'height': 1}, {'prices': [[0]]}, {'prices': None},
                      {'hand_size': 7}, {'joker_scoring': 2}, {'player_count': 3}):
            await player.game('create', profile_id=selected, **field, error='Conflicting field settings')

    assert (await player.game('list-profiles'))['profiles'] == saved['profiles']
    assert [room['game_id'] for room in await player.rooms()] == [game_id]


async def test_foreign_profile_is_indistinguishable_from_deleted_profile(player, register_player):
    other = await register_player()
    first = await player.game('save-profile', name='Своя', prices=[[1]])
    mine = await player.game('favorite-profile', profile_id=first['saved_profile_id'])
    other_saved = await other.game('save-profile', name='Своя', prices=[[2]])
    foreign_id = other_saved['saved_profile_id']
    theirs = await other.game('favorite-profile', profile_id=foreign_id)
    assert len(mine['profiles']) == len(theirs['profiles']) == 2

    async def assert_inaccessible():
        for action in ('save-profile', 'delete-profile', 'favorite-profile', 'create'):
            params = {'name': 'Изменено'} if action == 'save-profile' else {}
            await player.game(action, profile_id=foreign_id, **params, error='Profile not found')
        assert await player.game('list-profiles') == mine
        assert await player.rooms() == []

    await assert_inaccessible()
    assert await other.game('list-profiles') == theirs
    deleted = await other.game('delete-profile', profile_id=foreign_id)
    await assert_inaccessible()
    assert await other.game('list-profiles') == deleted


async def test_concurrent_profile_limit_and_slot_reuse(player, register_player, service_client):
    for i in range(9):
        await player.game('save-profile', name=str(i), prices=[[0]])

    async def save(name):
        return await service_client.post('/game', json={
            'token': player.token, 'action': 'save-profile', 'name': name,
        })

    attempts = await asyncio.gather(save('Десятый'), save('Одиннадцатый'))
    success, rejected = sorted(attempts, key=lambda response: response.status)
    assert success.status == 200
    assert (rejected.status, rejected.text) == (400, 'Profile limit reached')
    items = (await player.game('list-profiles'))['profiles']
    assert len(items) == 11 and items[0]['profile_id'] == 0
    assert items == success.json()['profiles']

    other = await register_player()
    assert len((await other.game('save-profile', name='0'))['profiles']) == 2
    selected = items[1]['profile_id']
    await player.game('save-profile', profile_id=selected, name='Обновлено', prices=[[4]])
    await player.game('delete-profile', profile_id=selected)
    replacement = await player.game('save-profile', name='Обновлено')
    assert len(replacement['profiles']) == 11
    assert replacement['saved_profile_id'] != selected


def test_schema_upgrade_preserves_existing_data_and_enforces_one_favorite(tmp_path):
    schema = (Path(__file__).resolve().parents[1] / 'sqlite/users_1.sql').read_text()
    path = tmp_path / 'upgrade.db'
    with closing(sqlite3.connect(path)) as db:
        # Simulate a volume created before the profiles table was introduced.
        db.executescript(schema)
        db.executescript("""
            DROP TABLE game_profiles;
            INSERT INTO users (username, email) VALUES ('old', 'old@example.com');
            INSERT INTO games (host_user_id) VALUES (1);
        """)
        db.executescript(schema)
        assert db.execute('SELECT username FROM users JOIN games ON users.id = host_user_id').fetchall() == [('old',)]
        db.execute("INSERT INTO game_profiles (user_id,name,field_json,is_favorite) VALUES (1,'A','{}',1)")
        db.commit()

    with closing(sqlite3.connect(path)) as db:
        db.executescript(schema)
        assert db.execute('SELECT name, is_favorite FROM game_profiles').fetchall() == [('A', 1)]
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("INSERT INTO game_profiles (user_id,name,field_json,is_favorite) VALUES (1,'B','{}',1)")
        db.execute('DELETE FROM games')
        db.execute('DELETE FROM users')
        assert db.execute('SELECT * FROM game_profiles').fetchall() == []
