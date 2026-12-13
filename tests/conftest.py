import json
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest

pytest_plugins = ['pytest_userver.plugins.core']
USERVER_CONFIG_HOOKS = ['configure_test_databases']

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope='session')
def users_db(tmp_path_factory):
    path = tmp_path_factory.mktemp('scrabble') / 'users.db'
    with closing(sqlite3.connect(path)) as db:
        db.executescript((ROOT / 'sqlite/users_1.sql').read_text())
    return path


@pytest.fixture(scope='session')
def configure_test_databases(users_db):
    dictionary = users_db.with_name('dictionary.db')
    subprocess.run([
        sys.executable, ROOT / 'dictionary/import_opencorpora.py',
        ROOT / 'dictionary/tests/sample.xml', dictionary,
    ], check=True)

    def patch(config, config_vars):
        components = config['components_manager']['components']
        components['sqlitedb']['db-path'] = str(users_db)
        components['http-game_handler']['dictionary-path'] = str(dictionary)

    return patch


class Player:
    def __init__(self, client):
        self.client = client
        self.nick = 'test_' + uuid4().hex[:12]
        self.password = uuid4().hex

    async def login(self):
        response = await self.client.post('/login', json={
            'login': self.nick, 'passwd': self.password,
        })
        assert response.status == 200, response.text
        self.token = response.text

    async def game(self, action, *, error=None, **settings):
        response = await self.client.post('/game', json={
            'token': self.token, 'action': action, **settings,
        })
        if error is not None:
            assert (response.status, response.text) == (400, error), (action, settings)
            return
        assert response.status == 200, (action, settings, response.text)
        if action in ('create', 'join', 'start', 'end'):
            assert response.text.isdecimal() and int(response.text) > 0
            return int(response.text)
        return response.json()

    async def rooms(self):
        rooms = (await self.game('list'))['game_info_list']
        return [room for room in rooms if room['host_user_name'] == self.nick]

    async def connect(self, socket, game_id):
        await socket.send(json.dumps({'token': self.token, 'game_id': game_id}))
        await socket.send(json.dumps({'action': 'state'}))


@pytest.fixture
def register_player(service_client):
    async def register():
        player = Player(service_client)
        response = await service_client.post('/reg', json={
            'nick': player.nick, 'email': player.nick + '@example.com', 'passwd': player.password,
        })
        assert response.status == 200, response.text
        await player.login()
        return player

    return register


@pytest.fixture
async def player(register_player):
    return await register_player()
