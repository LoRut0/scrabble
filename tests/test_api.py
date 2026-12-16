import asyncio
import json

import pytest


async def test_register(service_client):
    resp = await service_client.post('/reg', json={
        'email': 'new@example.com',
        'passwd': 'somepass',
        'nick': 'newuser',
    })
    assert resp.status == 200


async def test_register_conflicts(service_client):
    original = {
        'email': 'owner@example.com',
        'nick': 'original_owner',
        'passwd': 'original-password',
    }
    other = {
        'email': 'other@example.com',
        'nick': 'other_player',
        'passwd': 'different-password',
    }
    resp = await service_client.post('/reg', json=original)
    assert resp.status == 200

    for email, nick, error in [
        (original['email'], other['nick'], 'UserExists'),
        (other['email'], original['nick'], 'NicknameExists'),
        (original['email'], original['nick'], 'UserExists'),
    ]:
        resp = await service_client.post('/reg', json={
            'email': email,
            'nick': nick,
            'passwd': other['passwd'],
        })
        assert resp.status == 400
        assert resp.text == error

    # Failed attempts must neither change the account nor reserve the free fields.
    resp = await service_client.post('/login', json={
        'login': original['email'],
        'passwd': original['passwd'],
    })
    assert resp.status == 200
    assert resp.headers['X-User-Nick'] == original['nick']
    resp = await service_client.post('/reg', json=other)
    assert resp.status == 200


async def test_login_wrong_password(service_client, player):
    resp = await service_client.post('/login', json={
        'login': player.nick,
        'passwd': 'wrongpassword',
    })
    assert (resp.status, resp.text) == (400, 'PasswdIncorrect')


async def test_list_games(player):
    assert await player.rooms() == []


async def test_create_and_join_game(player):
    game_id = await player.game('create')
    assert await player.game('join', game_id=game_id) == game_id
    assert await player.rooms() == [{
        'game_id': game_id, 'host_user_name': player.nick, 'num_of_users': 1,
        'width': 15, 'height': 15, 'hand_size': 7, 'joker_scoring': 1, 'player_count': 2,
        'show_drafts': False,
    }]


async def test_only_host_can_start_game(player, register_player):
    game_id = await player.game('create')
    guest = await register_player()
    await player.game('start', game_id=game_id, error='Game is not ready to start')
    await guest.game('start', game_id=game_id, error='User is not host')
    await guest.game('join', game_id=game_id)
    await guest.game('start', game_id=game_id, error='User is not host')
    assert await player.game('start', game_id=game_id) == game_id
    await guest.game('start', game_id=game_id, error='User is not host')


@pytest.mark.parametrize('settings, hand_size', [({}, 7), ({'hand_size': 2}, 2)])
async def test_websocket_auth(player, register_player, websocket_client, settings, hand_size):
    game_id = await player.game('create', **settings)
    guest = await register_player()
    assert await guest.game('join', game_id=game_id) == game_id
    assert await player.game('start', game_id=game_id) == game_id

    async with websocket_client.get('ws') as ws:
        await player.connect(ws, game_id)
        data = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        assert data['ongoing'] is True
        assert data['public']['letters'] == [[' '] * 15 for _ in range(15)]
        assert data['public']['hand_size'] == len(data['private']['hand']) == hand_size
        assert data['public']['joker_scoring'] == 1
        assert data['public']['player_count'] == 2
        assert data['public']['bag_size'] == 131 - 2 * hand_size
