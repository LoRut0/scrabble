import asyncio
import json
from contextlib import AsyncExitStack

import pytest


# The standard board is symmetric. Each line is a column in prices[x][y].
COLUMNS = [
    '400100040001004',
    '030002000200030',
    '003000101000300',
    '100300010003001',
    '000030000030000',
    '020002000200020',
    '001000101000100',
    '400100030001004',
]
STANDARD = [list(map(int, col)) for col in COLUMNS + COLUMNS[-2::-1]]
CUSTOM = {'width': 2, 'height': 3, 'prices': [[4, 0, 3], [1, 2, 0]]}


async def receive(ws):
    message = await asyncio.wait_for(ws.recv(), timeout=5)
    assert isinstance(message, str)
    return json.loads(message)


def lobby(settings, *, is_host=True, joined=1):
    return {
        'ongoing': False,
        'public': {'joker_scoring': 1, 'player_count': 2, 'num_of_users': joined, 'show_drafts': False, **settings},
        'private': {'is_host': is_host},
    }


async def test_helper_returns_standard_layout_without_creating_rooms(player):
    for settings in ({}, {'width': 1}, {'height': 64}, {'width': 64, 'height': 1},
                     {'width': 3, 'height': 2}, {'width': 64, 'height': 64}):
        width = settings.get('width', 15)
        height = settings.get('height', 15)
        expected = [[STANDARD[x][y] if x < 15 and y < 15 else 0 for y in range(height)]
                    for x in range(width)]
        assert await player.game('create-helper-field', **settings) == {
            'width': width, 'height': height, 'prices': expected,
        }
    assert await player.rooms() == []


async def test_create_infers_dimensions_and_preserves_column_order(player, websocket_client):
    tall = await player.game('create-helper-field', height=64)
    wide = await player.game('create-helper-field', width=64)
    for settings, expected in [
        ({'height': 64}, tall),
        ({'width': 64}, wide),
        ({'prices': [[0]]}, {'width': 1, 'height': 1, 'prices': [[0]]}),
        ({'prices': CUSTOM['prices']}, CUSTOM),
        ({'width': 2, 'prices': CUSTOM['prices']}, CUSTOM),
        ({'height': 3, 'prices': CUSTOM['prices']}, CUSTOM),
        (CUSTOM, CUSTOM),
    ]:
        game_id = await player.game('create', **settings)
        assert await player.rooms() == [{
            'host_user_name': player.nick, 'game_id': game_id, 'num_of_users': 1,
            'width': expected['width'], 'height': expected['height'], 'hand_size': 7,
            'joker_scoring': 1, 'player_count': 2, 'show_drafts': False,
        }]
        async with websocket_client.get('ws') as ws:
            await player.connect(ws, game_id)
            assert await receive(ws) == lobby({**expected, 'hand_size': 7})


async def test_favorite_is_only_applied_when_requested(player, websocket_client):
    custom = {**CUSTOM, 'hand_size': 10, 'joker_scoring': 2, 'player_count': 5}
    saved = await player.game('save-profile', name='Мини', **custom)
    profile_id = saved['saved_profile_id']
    favorite = await player.game('favorite-profile', profile_id=profile_id)
    standard = {'width': 15, 'height': 15, 'prices': STANDARD, 'hand_size': 7}
    for settings, expected in [
        ({}, standard),
        ({'profile_id': 0}, standard),
        ({'profile_id': profile_id}, custom),
        ({'profile_id': profile_id, 'show_drafts': True}, {**custom, 'show_drafts': True}),
        ({'width': 1, 'height': 1}, {'width': 1, 'height': 1, 'prices': [[4]], 'hand_size': 7}),
        ({'hand_size': 5}, {**standard, 'hand_size': 5}),
        ({'player_count': 3}, {**standard, 'player_count': 3}),
        ({'joker_scoring': 2}, {**standard, 'joker_scoring': 2}),
    ]:
        game_id = await player.game('create', **settings)
        async with websocket_client.get('ws') as ws:
            await player.connect(ws, game_id)
            assert await receive(ws) == lobby(expected)
    assert await player.game('list-profiles') == favorite


async def test_maximum_custom_field_round_trips_through_profile_and_room(player, websocket_client):
    prices = [[0] * 64 for _ in range(64)]
    prices[0][63], prices[63][0], prices[63][63] = 1, 2, 4
    expected = {'width': 64, 'height': 64, 'prices': prices, 'hand_size': 7, 'joker_scoring': 1, 'player_count': 2}
    saved = await player.game('save-profile', name='Максимум', prices=prices)
    profile_id = saved['saved_profile_id']
    assert saved['profiles'][1] == {'profile_id': profile_id, 'name': 'Максимум', **expected}
    game_id = await player.game('create', profile_id=profile_id)
    async with websocket_client.get('ws') as ws:
        await player.connect(ws, game_id)
        assert await receive(ws) == lobby(expected)


async def test_invalid_settings_preserve_existing_room_and_profile(player):
    game_id = await player.game('create', **CUSTOM)
    saved = await player.game('save-profile', name='Поле', **CUSTOM)
    profile = {'profile_id': saved['saved_profile_id'], 'name': 'Не сохранять'}

    for value in (0, 1, 'true', None, []):
        await player.game('create', show_drafts=value, error='Invalid draft visibility')

    for value in (0, 1, -1, 7, 2.5, '3', None, True, 2**32):
        await player.game('create', player_count=value, error='Invalid player count')
        await player.game('save-profile', **profile, player_count=value, error='Invalid player count')
        await player.game('save-profile', name='Новое', player_count=value, error='Invalid player count')

    for count in range(3, 7):
        invalid = {'player_count': count, 'hand_size': 131 // count + 1}
        await player.game('create', **invalid, error='Not enough tiles for all players')
        await player.game('save-profile', **profile, **invalid, error='Not enough tiles for all players')
        await player.game('save-profile', name='Новое', **invalid, error='Not enough tiles for all players')

    for value in (0, 3, -1, 1.5, '2', None, True, 2**32):
        await player.game('create', joker_scoring=value, error='Invalid joker scoring')
        await player.game('save-profile', **profile, joker_scoring=value, error='Invalid joker scoring')
        await player.game('save-profile', name='Новое', joker_scoring=value, error='Invalid joker scoring')

    for value in (0, 1, -1, 66, 2.5, '7', None, True, 2**32):
        await player.game('create', hand_size=value, error='Invalid hand size')
        await player.game('save-profile', **profile, hand_size=value, error='Invalid hand size')
        await player.game('save-profile', name='Новое', hand_size=value, error='Invalid hand size')

    for key in ('width', 'height'):
        for value in (0, -1, 65, 1.5, '2', None, False, 2**32):
            for action in ('create-helper-field', 'create', 'save-profile'):
                params = profile if action == 'save-profile' else {}
                await player.game(action, **params, **{key: value}, error='Invalid field dimensions')

    for invalid in [
        None, {}, '12', [], [[]], [0], [[0], None], [[1], [1, 2]],
        [[0]] * 65, [[0] * 65], [[-1]], [[5]], [[True]], [[1.5]], [['2']], [[None]],
    ]:
        await player.game('create', prices=invalid, error='Invalid prices')
        await player.game('save-profile', **profile, prices=invalid, error='Invalid prices')
    for dims in ({'width': 3}, {'height': 2}):
        await player.game('create', **dims, prices=CUSTOM['prices'], error='Invalid prices')
        await player.game('save-profile', **profile, **dims, prices=CUSTOM['prices'], error='Invalid prices')

    assert (await player.game('list-profiles'))['profiles'] == saved['profiles']
    assert [room['game_id'] for room in await player.rooms()] == [game_id]


@pytest.mark.parametrize('action', [
    'create-helper-field', 'list-profiles', 'save-profile', 'favorite-profile',
    'delete-profile', 'create',
])
async def test_game_settings_require_authentication(service_client, action):
    response = await service_client.post('/game', json={'action': action, 'token': 'unknown'})
    assert (response.status, response.text) == (400, 'invalid token from user')


@pytest.mark.parametrize('count', [3, 4, 5, 6])
async def test_player_count_controls_seats_deal_and_turns(player, register_player, websocket_client, count):
    settings = {**CUSTOM, 'player_count': count, 'hand_size': 131 // count}
    saved = await player.game('save-profile', name='Партия', **settings)
    game_id = await player.game('create', profile_id=saved['saved_profile_id'])
    players = [player] + [await register_player() for _ in range(count - 1)]
    extra = await register_player()
    async with AsyncExitStack() as stack:
        sockets = []
        for i, actor in enumerate(players):
            if i:
                await player.game('start', game_id=game_id, error='Game is not ready to start')
                await actor.game('join', game_id=game_id)
            # A repeated join must not take another seat or send another update.
            await actor.game('join', game_id=game_id)
            ws = await stack.enter_async_context(websocket_client.get('ws'))
            await actor.connect(ws, game_id)
            sockets.append(ws)
            for seat, connection in enumerate(sockets):
                assert await receive(connection) == lobby(settings, is_host=seat == 0, joined=i + 1)

        room, = await player.rooms()
        assert room['num_of_users'] == room['player_count'] == count
        await extra.game('join', game_id=game_id, error='Game is full')
        await players[-1].game('start', game_id=game_id, error='User is not host')
        await player.game('start', game_id=game_id)
        await players[-1].game('join', game_id=game_id)
        await extra.game('join', game_id=game_id, error='Game is full')

        for current in range(count):
            for seat, ws in enumerate(sockets):
                frame = await receive(ws)
                public = frame['public']
                assert frame['ongoing'] and public['player_count'] == count
                assert [p['nick'] for p in public['players']] == [actor.nick for actor in players]
                assert public['current_player'] == current
                assert public['bag_size'] == 131 % count
                assert len(frame['private']['hand']) == settings['hand_size']
                assert ('pending_score' in frame['private']) == (seat == current)
            await sockets[current].send(json.dumps({'action': 'pass'}))
        for ws in sockets:
            final = await receive(ws)
            assert not final['ongoing'] and final['result']['reason'] == 'passes'
            assert [p['outcome'] for p in final['result']['players']] == ['draw'] * count


async def test_live_drafts_are_shared_only_on_the_board(player, register_player, websocket_client):
    guest, third = await register_player(), await register_player()
    game_id = await player.game('create', player_count=3, show_drafts=True)
    assert (await player.rooms())[0]['show_drafts'] is True
    for actor in (guest, third):
        await actor.game('join', game_id=game_id)
    await player.game('start', game_id=game_id)
    async with AsyncExitStack() as stack:
        host, other, observer = [await stack.enter_async_context(websocket_client.get('ws')) for _ in range(3)]
        await player.connect(host, game_id)
        hand = (await receive(host))['private']['hand']
        letter = next(t for t in hand if t != '*')
        for actor, ws in [(guest, other), (third, observer)]:
            await actor.connect(ws, game_id)
            assert (await receive(ws))['public']['pending_tiles'] == []

        async def edit(coords, letters, expected, error=None):
            await host.send(json.dumps({'action': 'place', 'coordinates': coords, 'letters': letters}))
            reply = await receive(host)
            if error:
                assert reply == {'error': error}
            else:
                assert reply['public']['pending_tiles'] == expected
            for ws in (other, observer):
                assert await receive(ws) == {
                    'event': 'draft', 'public': {'current_player': 0, 'pending_tiles': expected},
                }

        for x in (7, 8):
            draft = [{'x': x, 'y': 7, 'letter': letter}]
            await edit([[x, 7]], letter, draft, 'No word formed')
        await other.send(json.dumps({'action': 'state'}))
        current = await receive(other)
        assert current['public']['pending_tiles'] == draft
        assert current['public']['letters'][8][7] == ' '
        assert set(current['private']) == {'user_id', 'hand'}
        await edit([], '', [])
        await edit([[8, 7]], letter, draft, 'No word formed')
        for cell in ([], [7], [7, 7, 0], [7, '7'], None):
            await edit([cell], letter, [], 'Malformed coordinate')
        await host.send(json.dumps({'action': 'state'}))
        cleared = await receive(host)
        assert cleared['private']['pending_score'] == -1
        assert 'pending_tiles' not in cleared['private']
        await edit([[7, 7], [7, 7]], ''.join(hand[:2]).replace('*', 'А'), [],
                   'Coordinates already occupied by another Tile')
        await edit([[8, 7]], letter, draft, 'No word formed')
        await host.send(json.dumps({'action': 'pass'}))
        for ws in (host, other, observer):
            frame = await receive(ws)
            assert frame['public']['current_player'] == 1
            assert frame['public']['pending_tiles'] == []


async def test_room_keeps_its_settings_after_profile_changes(player, register_player, websocket_client):
    guest = await register_player()
    settings = {**CUSTOM, 'hand_size': 65, 'joker_scoring': 2, 'player_count': 2}
    saved = await player.game('save-profile', name='Дуэль', **settings)
    profile_id = saved['saved_profile_id']
    game_id = await player.game('create', profile_id=profile_id)
    await player.game('save-profile', profile_id=profile_id, name='Дуэль', prices=[[0]],
                      hand_size=2, joker_scoring=1, player_count=6)
    await player.game('delete-profile', profile_id=profile_id)
    assert (await player.rooms())[0]['hand_size'] == 65
    assert (await player.rooms())[0]['joker_scoring'] == 2
    assert (await player.rooms())[0]['player_count'] == 2
    assert await guest.game('join', game_id=game_id) == game_id

    async with websocket_client.get('ws') as host_ws, websocket_client.get('ws') as guest_ws:
        for actor, ws in [(player, host_ws), (guest, guest_ws)]:
            await actor.connect(ws, game_id)
            assert await receive(ws) == lobby(settings, is_host=actor is player, joined=2)

        assert await player.game('start', game_id=game_id) == game_id
        host, other = await receive(host_ws), await receive(guest_ws)
        assert host['ongoing'] is other['ongoing'] is True
        assert host['public'] == other['public']
        public = host['public']
        assert {k: public[k] for k in settings} == settings
        assert public['letters'] == [[' '] * 3 for _ in range(2)]
        assert public['current_player'] == 0
        assert 'hand' not in public and all('hand' not in p for p in public['players'])
        assert len(host['private']['hand']) == len(other['private']['hand']) == 65
        assert public['bag_size'] == 1
        assert host['private']['pending_score'] == -1
        assert 'pending_score' not in other['private']

        letter = next(tile for tile in host['private']['hand'] if tile != '*')
        for cell in ([2, 0], [0, 3], [-1, 0]):
            await host_ws.send(json.dumps({
                'action': 'place', 'letters': letter, 'coordinates': [cell],
            }))
            assert await receive(host_ws) == {'error': 'Coordinates out of board'}
        await host_ws.send(json.dumps({'action': 'pass'}))
        host_after, guest_after = await receive(host_ws), await receive(guest_ws)
        first, second = public['players']
        assert host_after['public'] == guest_after['public'] == {
            **public, 'current_player': 1, 'players': [{**first, 'passes': 1}, second],
        }
        assert 'pending_score' not in host_after['private']
        assert guest_after['private'] == {**other['private'], 'pending_score': -1}

        # A full exchange returns the tiles to the bag before drawing replacements.
        await guest_ws.send(json.dumps({'action': 'change', 'tiles': ''.join(other['private']['hand'])}))
        host_again, guest_again = await receive(host_ws), await receive(guest_ws)
        assert host_again == host
        assert guest_again['public'] == public
        assert len(guest_again['private']['hand']) == 65
        assert 'pending_score' not in guest_again['private']
