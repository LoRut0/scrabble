import asyncio
import json
import sqlite3
from contextlib import closing
from pathlib import Path


FIELD = {'width': 3, 'height': 2, 'prices': [[1, 0], [0, 4], [3, 2]]}


async def test_template_crud_and_profile_snapshot(player, users_db, websocket_client):
    initial = {'templates': []}
    assert await player.game('list-board-templates') == initial
    rules = {'player_count': 4, 'hand_size': 8, 'joker_scoring': 2}
    saved = await player.game('save-board-template', name='  Дуэль  ', **FIELD, **rules)
    template_id = saved['saved_template_id']
    assert template_id > 0
    board = {'template_id': template_id, 'name': 'Дуэль', **FIELD}
    assert saved == {'templates': [board], 'saved_template_id': template_id}
    await player.login()
    assert await player.game('list-board-templates') == {'templates': [board]}

    with closing(sqlite3.connect(users_db)) as db:
        raw = db.execute(
            'SELECT b.field_json FROM board_templates b JOIN users u ON u.id = b.user_id '
            'WHERE b.id = ? AND u.username = ?', (template_id, player.nick),
        ).fetchone()[0]
    assert json.loads(raw) == FIELD

    profile = await player.game('save-profile', name='Дуэль', **FIELD, **rules)
    game_id = await player.game('create', profile_id=profile['saved_profile_id'])
    edited = {
        'template_id': template_id, 'name': 'Другое поле',
        'width': 2, 'height': 1, 'prices': [[4], [2]],
    }
    updated = await player.game('save-board-template', **edited)
    assert updated == {'templates': [edited], 'saved_template_id': template_id}
    assert await player.game('list-board-templates') == {'templates': [edited]}
    assert await player.game('delete-board-template', template_id=template_id) == initial
    assert await player.game('list-board-templates') == initial

    # Loading a layout into a profile copies it. The room also owns a snapshot.
    assert (await player.game('list-profiles'))['profiles'] == profile['profiles']
    async with websocket_client.get('ws') as ws:
        await player.connect(ws, game_id)
        state = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
        assert state['public'] == {**FIELD, **rules, 'num_of_users': 1, 'show_drafts': False}


async def test_template_rename_and_layout_are_independent(player):
    saved = await player.game('save-board-template', name='Первое', **FIELD)
    template_id = saved['saved_template_id']

    async def update(**changes):
        response = await player.game('save-board-template', template_id=template_id, **changes)
        assert response['saved_template_id'] == template_id
        board, = response['templates']
        assert board['template_id'] == template_id
        return board

    replacement = {'width': 1, 'height': 2, 'prices': [[4, 3]]}
    assert await update(**replacement) == {'template_id': template_id, 'name': 'Первое', **replacement}
    assert await update(name='  Второе  ') == {'template_id': template_id, 'name': 'Второе', **replacement}

    # Two tabs submit independent edits. The order of completion must not matter.
    await asyncio.gather(update(name='Третье'), update(**FIELD))
    expected = {'templates': [{'template_id': template_id, 'name': 'Третье', **FIELD}]}
    assert await player.game('list-board-templates') == expected

    for changes, error in [
        ({}, 'Empty template update'),
        ({'player_count': 3}, 'Empty template update'),
        ({'name': None}, 'Invalid template name'),
        ({'name': '   ', **replacement}, 'Invalid template name'),
        ({'prices': [[1]]}, 'Invalid field dimensions'),
        ({'width': 1, 'height': 2}, 'Invalid prices'),
        ({**replacement, 'prices': [[4, 5]]}, 'Invalid prices'),
    ]:
        await player.game('save-board-template', template_id=template_id, error=error, **changes)
    assert await player.game('list-board-templates') == expected


async def test_template_access_is_scoped_to_the_owner(player, register_player):
    other = await register_player()
    theirs = await other.game('save-board-template', name='Моё поле', **FIELD)
    foreign_id = theirs['saved_template_id']
    assert await player.game('list-board-templates') == {'templates': []}
    mine = await player.game('save-board-template', name='Моё поле', **FIELD)

    async def assert_inaccessible():
        for changes in [{'name': 'Моё поле', **FIELD}, {'name': 'Другое'}, FIELD]:
            await player.game('save-board-template', template_id=foreign_id,
                              error='Template not found', **changes)
        await player.game('delete-board-template', template_id=foreign_id, error='Template not found')
        assert (await player.game('list-board-templates'))['templates'] == mine['templates']

    await assert_inaccessible()
    assert (await other.game('list-board-templates'))['templates'] == theirs['templates']
    await other.game('delete-board-template', template_id=foreign_id)
    await assert_inaccessible()


async def test_template_names_and_ids(player):
    name = 'я' * 39 + '🎲'
    saved = await player.game('save-board-template', name='\u00a0' + name + '\u3000', **FIELD)
    assert saved['templates'][0]['name'] == name
    other = await player.game('save-board-template', name='Default', **FIELD)
    for invalid in [None, 42, '', ' \t\u00a0', 'а\nб', 'а\x7fб', name + 'а']:
        await player.game('save-board-template', name=invalid, error='Invalid template name', **FIELD)
    await player.game('save-board-template', error='Invalid template name', **FIELD)
    await player.game('save-board-template', template_id=other['saved_template_id'],
                      name=name, error='Template name already exists')
    for opts in ({}, {'template_id': other['saved_template_id']}):
        await player.game('save-board-template', name=' ' + name, error='Template name already exists',
                          **opts, **FIELD)
    for invalid in [None, False, -1, 0, '1', 1.5, 2**63]:
        await player.game('save-board-template', template_id=invalid, name='Поле',
                          error='Invalid template id', **FIELD)
        await player.game('delete-board-template', template_id=invalid, error='Invalid template id')
    await player.game('delete-board-template', error='Invalid template id')
    assert (await player.game('list-board-templates'))['templates'] == other['templates']


async def test_invalid_layout_keeps_saved_board(player):
    saved = await player.game('save-board-template', name='Исходное', **FIELD)
    for opts in ({}, {'template_id': saved['saved_template_id']}):
        for key in FIELD:
            partial = {k: v for k, v in FIELD.items() if k != key}
            error = 'Invalid prices' if key == 'prices' else 'Invalid field dimensions'
            await player.game('save-board-template', name='Новое', error=error, **opts, **partial)
        for changes in [{'width': 0}, {'height': 65}, {'width': True}]:
            await player.game('save-board-template', name='Новое', error='Invalid field dimensions',
                              **opts, **{**FIELD, **changes})
        for prices in (None, [], [[1]], [[0, 0], [1], [1, 1]], [[5, 0], [0, 1], [0, 1]]):
            await player.game('save-board-template', name='Новое', error='Invalid prices',
                              **opts, **{**FIELD, 'prices': prices})
    assert (await player.game('list-board-templates'))['templates'] == saved['templates']


async def test_concurrent_template_limit_and_reuse(player, service_client):
    for i in range(19):
        await player.game('save-board-template', name=str(i), **FIELD)

    async def save(name):
        return await service_client.post('/game', json={
            'token': player.token, 'action': 'save-board-template', 'name': name, **FIELD,
        })

    attempts = await asyncio.gather(save('Один'), save('Два'))
    accepted, refused = sorted(attempts, key=lambda response: response.status)
    assert accepted.status == 200
    assert (refused.status, refused.text) == (400, 'Template limit reached')
    items = (await player.game('list-board-templates'))['templates']
    assert len(items) == 20
    first = items[0]['template_id']
    changed = await player.game('save-board-template', template_id=first, name='Обновлено', **FIELD)
    assert changed['saved_template_id'] == first
    await player.game('delete-board-template', template_id=first)
    replacement = await player.game('save-board-template', name='Обновлено', **FIELD)
    assert len(replacement['templates']) == 20
    assert replacement['saved_template_id'] != first


def test_template_schema_upgrade_preserves_profiles(tmp_path):
    schema = (Path(__file__).resolve().parents[1] / 'sqlite/users_1.sql').read_text()
    with closing(sqlite3.connect(tmp_path / 'upgrade.db')) as db:
        db.executescript(schema)
        db.executescript("""
            DROP TABLE board_templates;
            INSERT INTO users (username, email) VALUES ('old', 'old@example.com');
            INSERT INTO game_profiles (user_id,name,field_json,is_favorite) VALUES (1,'A','{}',1);
        """)
        db.executescript(schema)
        db.execute("INSERT INTO board_templates (user_id,name,field_json) VALUES (1,'A',?)",
                   (json.dumps(FIELD),))
        db.commit()
        db.executescript(schema)
        assert db.execute('SELECT name, is_favorite FROM game_profiles').fetchall() == [('A', 1)]
        assert db.execute('SELECT name FROM board_templates').fetchall() == [('A',)]
        db.execute('DELETE FROM users')
        assert db.execute('SELECT * FROM board_templates').fetchall() == []
