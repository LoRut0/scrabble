import asyncio
import json

import pytest


DEFAULT_RULES = {
    'mode': 'all', 'parts_of_speech': [],
    'exclude': ['Name', 'Surn', 'Patr', 'Geox', 'Orgn', 'Trad', 'Abbr', 'Init', 'Erro', 'Dist', 'Hypo'],
}


async def test_dictionary_search(player):
    async def lookup(word):
        return await player.game('search-dictionary', word=word)

    assert await lookup('  ЁЛКА ') == {'word': 'елка', 'status': 'allowed', 'matches': []}
    assert (await lookup('москва'))['status'] == 'excluded'
    assert (await lookup('ыы'))['status'] == 'unknown'
    assert (await lookup('ПИ'))['matches'] == ['пила', 'пилы']
    assert (await lookup('ос'))['matches'] == ['осел']
    assert (await lookup('ел'))['matches'] == ['елка']
    for word in ('', 'я', 'а' * 16, 'ко-т', 'кoт', 'к от', None, 42):
        await player.game('search-dictionary', word=word, error='Invalid dictionary word')


async def test_personal_dictionaries(player, register_player):
    guest = await register_player()
    saved = await player.game('save-dictionary', name='  Домашний ')
    key = {'dictionary_id': saved['saved_dictionary_id']}
    assert saved['dictionaries'] == [{**key, 'name': 'Домашний'}]
    await player.game('save-dictionary', name='Домашний', error='Dictionary name already exists')
    await player.game('save-dictionary', name='  ', error='Invalid dictionary name')
    assert (await guest.game('list-dictionaries'))['dictionaries'] == []
    await guest.game('save-dictionary', name='Домашний')
    old = await guest.game('create')
    for action, args in [('get-dictionary', {}), ('save-dictionary', {'name': 'Новое'}),
                         ('search-dictionary', {'word': 'по'}),
                         ('set-dictionary-rules', {'rules': DEFAULT_RULES}),
                         ('set-dictionary-word', {'word': 'по', 'allowed': False}),
                         ('delete-dictionary', {}), ('create', {'profile_id': 0})]:
        await guest.game(action, **key, **args, error='Dictionary not found')
    for value in (0, -1, True, None, '1', 1.2):
        await guest.game('create', dictionary_id=value, error='Invalid dictionary id')
    assert (await guest.rooms())[0]['game_id'] == old

    for params, error in [({'word': 'а', 'allowed': True}, 'Invalid dictionary word'),
                          ({'word': 'по', 'allowed': 0}, 'Invalid dictionary modifier'),
                          ({'word': 'по'}, 'Invalid dictionary modifier')]:
        await player.game('set-dictionary-word', **key, **params, error=error)
    await player.game('set-dictionary-word', **key, word='ЁЛКА', allowed=False)
    await player.game('set-dictionary-word', **key, word='Москва', allowed=True)
    await player.game('save-dictionary', **key, name='Второй')
    await player.login()
    assert await player.game('get-dictionary', **key) == {
        **key, 'name': 'Второй', 'modifiers': {'елка': False, 'москва': True}, 'rules': DEFAULT_RULES,
    }
    reset = await player.game('set-dictionary-word', **key, word='елка', allowed=None)
    assert reset['modifiers'] == {'москва': True}
    assert (await player.game('search-dictionary', word='москва'))['status'] == 'excluded'
    await player.game('create', **key, profile_id=0)
    assert (await player.rooms())[0]['dictionary_name'] == 'Второй'
    await player.game('delete-dictionary', **key)
    await player.game('create', **key, error='Dictionary not found')
    assert (await player.rooms())[0]['dictionary_name'] == 'Второй'
    await player.game('create')
    assert 'dictionary_name' not in (await player.rooms())[0]


async def test_personal_dictionary_filters(player):
    first = await player.game('save-dictionary', name='Мой')
    second = await player.game('save-dictionary', name='Второй')
    key = {'dictionary_id': first['saved_dictionary_id']}

    async def lookup(word):
        return await player.game('search-dictionary', **key, word=word)

    assert (await lookup('москва'))['allowed'] is False
    rules = {'mode': 'custom', 'parts_of_speech': ['NOUN', 'VERB'], 'exclude': ['Name', 'Abbr']}
    assert await player.game('set-dictionary-rules', **key, rules=rules) == {**key, 'rules': rules}
    await player.game('save-dictionary', **key, name='Переименован')
    await player.login()
    assert (await player.game('get-dictionary', **key))['rules'] == rules
    assert (await player.game('get-dictionary', dictionary_id=second['saved_dictionary_id']))['rules'] == DEFAULT_RULES
    assert await lookup('Москва') == {**key, 'word': 'москва', 'status': 'excluded', 'allowed': True, 'matches': []}
    assert (await lookup('роза'))['allowed'] is True
    assert (await lookup('вуз'))['allowed'] is False
    assert (await lookup('по'))['allowed'] is False
    assert (await lookup('пилы'))['allowed'] is True
    await player.game('set-dictionary-word', **key, word='по', allowed=True)
    await player.game('set-dictionary-rules', **key, rules={**DEFAULT_RULES, 'mode': 'erudit'})
    assert (await lookup('по'))['allowed'] is True
    assert (await lookup('пилы'))['allowed'] is False
    assert (await lookup('ножницы'))['allowed'] is True
    await player.game('set-dictionary-word', **key, word='по', allowed=None)
    assert (await lookup('по'))['allowed'] is False
    await player.game('set-dictionary-rules', **key, rules={})
    assert (await lookup('по'))['allowed'] is True
    assert (await lookup('москва'))['allowed'] is False


async def test_dictionary_rejects_bad_filters(player):
    key = {'dictionary_id': (await player.game('save-dictionary', name='Правила'))['saved_dictionary_id']}
    for bad in (None, [], 'all', {'mode': 'custom'}, {**DEFAULT_RULES, 'mode': 'unknown'},
                {**DEFAULT_RULES, 'mode': 'custom'}, {**DEFAULT_RULES, 'exclude': ['Name', 'Name']},
                {**DEFAULT_RULES, 'exclude': ['NOUN']}, {**DEFAULT_RULES, 'exclude': [0]},
                {**DEFAULT_RULES, 'parts_of_speech': ['NOUN']}, {**DEFAULT_RULES, 'fold_yo': False},
                {**DEFAULT_RULES, 'min_length': 3}, {**DEFAULT_RULES, 'mode': 'custom', 'parts_of_speech': ['Geox']}):
        await player.game('set-dictionary-rules', **key, rules=bad, error='Invalid dictionary rules')
    assert (await player.game('get-dictionary', **key))['rules'] == DEFAULT_RULES


@pytest.mark.parametrize('block_by_filter', [True, False])
async def test_room_keeps_dictionary_snapshot(player, register_player, websocket_client, block_by_filter):
    guest = await register_player()
    saved = await player.game('save-dictionary', name='Замена')
    key = {'dictionary_id': saved['saved_dictionary_id']}
    if block_by_filter:
        rules = {**DEFAULT_RULES, 'mode': 'custom', 'parts_of_speech': ['NOUN']}
        await player.game('set-dictionary-rules', **key, rules=rules)
    else:
        await player.game('set-dictionary-word', **key, word='по', allowed=False)
    await player.game('set-dictionary-word', **key, word='оп', allowed=True)
    game_id = await player.game('create', **key, hand_size=65, prices=[[0], [0]])
    await player.game('set-dictionary-rules', **key, rules=DEFAULT_RULES)
    await player.game('set-dictionary-word', **key, word='оп', allowed=None)
    await player.game('delete-dictionary', **key)
    await guest.game('join', game_id=game_id)
    await player.game('start', game_id=game_id)

    async def receive(ws):
        return json.loads(await asyncio.wait_for(ws.recv(), timeout=5))

    # With one tile left in the bag, one player can spell both permutations.
    actor = player
    async with websocket_client.get('ws') as ws:
        await player.connect(ws, game_id)
        hand = (await receive(ws))['private']['hand']
        if sum(letter not in hand for letter in 'ПО') > hand.count('*'):
            await ws.send(json.dumps({'action': 'pass'}))
            await receive(ws)
            actor = guest
    async with websocket_client.get('ws') as ws:
        await actor.connect(ws, game_id)
        public = (await receive(ws))['public']
        assert public['dictionary_name'] == 'Замена' and 'modifiers' not in public
        placement = {'action': 'place', 'coordinates': [[0, 0], [1, 0]]}
        await ws.send(json.dumps({**placement, 'letters': 'ПО'}))
        assert await receive(ws) == {'error': 'Word does not exist'}
        await ws.send(json.dumps({**placement, 'letters': 'ОП'}))
        assert (await receive(ws))['private']['pending_score'] == 3
        await ws.send(json.dumps({'action': 'submit'}))
        assert (await receive(ws))['result']['reason'] == 'empty_bag'
