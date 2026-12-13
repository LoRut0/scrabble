import asyncio
import json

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
            'width': expected['width'], 'height': expected['height'],
        }]
        async with websocket_client.get('ws') as ws:
            await player.connect(ws, game_id)
            assert await receive(ws) == {'ongoing': False, 'public': expected}


async def test_favorite_is_only_applied_when_requested(player, websocket_client):
    saved = await player.game('save-profile', name='Мини', **CUSTOM)
    profile_id = saved['saved_profile_id']
    favorite = await player.game('favorite-profile', profile_id=profile_id)
    standard = {'width': 15, 'height': 15, 'prices': STANDARD}
    for settings, expected in [
        ({}, standard),
        ({'profile_id': 0}, standard),
        ({'profile_id': profile_id}, CUSTOM),
        ({'width': 1, 'height': 1}, {'width': 1, 'height': 1, 'prices': [[4]]}),
    ]:
        game_id = await player.game('create', **settings)
        async with websocket_client.get('ws') as ws:
            await player.connect(ws, game_id)
            assert await receive(ws) == {'ongoing': False, 'public': expected}
    assert await player.game('list-profiles') == favorite


async def test_maximum_custom_field_round_trips_through_profile_and_room(player, websocket_client):
    prices = [[0] * 64 for _ in range(64)]
    prices[0][63], prices[63][0], prices[63][63] = 1, 2, 4
    expected = {'width': 64, 'height': 64, 'prices': prices}
    saved = await player.game('save-profile', name='Максимум', prices=prices)
    profile_id = saved['saved_profile_id']
    assert saved['profiles'][1] == {'profile_id': profile_id, 'name': 'Максимум', **expected}
    game_id = await player.game('create', profile_id=profile_id)
    async with websocket_client.get('ws') as ws:
        await player.connect(ws, game_id)
        assert await receive(ws) == {'ongoing': False, 'public': expected}


async def test_invalid_fields_preserve_existing_room_and_profile(player):
    game_id = await player.game('create', **CUSTOM)
    saved = await player.game('save-profile', name='Поле', **CUSTOM)
    profile = {'profile_id': saved['saved_profile_id'], 'name': 'Не сохранять'}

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


async def test_room_keeps_its_layout_after_profile_changes(player, register_player, websocket_client):
    guest = await register_player()
    saved = await player.game('save-profile', name='Дуэль', **CUSTOM)
    profile_id = saved['saved_profile_id']
    game_id = await player.game('create', profile_id=profile_id)
    await player.game('save-profile', profile_id=profile_id, name='Дуэль', prices=[[0]])
    await player.game('delete-profile', profile_id=profile_id)
    assert await guest.game('join', game_id=game_id) == game_id

    async with websocket_client.get('ws') as host_ws, websocket_client.get('ws') as guest_ws:
        for actor, ws in [(player, host_ws), (guest, guest_ws)]:
            await actor.connect(ws, game_id)
            assert await receive(ws) == {'ongoing': False, 'public': CUSTOM}

        assert await player.game('start', game_id=game_id) == game_id
        host, other = await receive(host_ws), await receive(guest_ws)
        assert host['ongoing'] is other['ongoing'] is True
        assert host['public'] == other['public']
        public = host['public']
        assert {k: public[k] for k in CUSTOM} == CUSTOM
        assert public['letters'] == [[' '] * 3 for _ in range(2)]
        assert public['current_player'] == 0
        assert 'hand' not in public and all('hand' not in p for p in public['players'])
        assert len(host['private']['hand']) == len(other['private']['hand']) == 7
        assert host['private']['pending_score'] == -1
        assert 'pending_score' not in other['private']

        for cell in ([2, 0], [0, 3], [-1, 0]):
            await host_ws.send(json.dumps({
                'action': 'place', 'letters': host['private']['hand'][0], 'coordinates': [cell],
            }))
            assert await receive(host_ws) == {'error': 'Coordinates out of board'}
        await host_ws.send(json.dumps({'action': 'pass'}))
        host_after, guest_after = await receive(host_ws), await receive(guest_ws)
        assert host_after['public'] == guest_after['public'] == {**public, 'current_player': 1}
        assert 'pending_score' not in host_after['private']
        assert guest_after['private'] == {**other['private'], 'pending_score': -1}
