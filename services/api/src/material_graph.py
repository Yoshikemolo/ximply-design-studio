"""Procedural materials (ADR-0046), checked with the same table of nodes as the editor."""
import json
import math
import re
from pathlib import Path

TABLE = json.loads((Path(__file__).parent / 'material_nodes.json').read_text(encoding='utf-8'))
KINDS, LIMITS = TABLE['nodes'], TABLE['limits']
HEX = re.compile(r'#[0-9a-fA-F]{6}')


def require(condition: object) -> None:
    if not condition:
        raise ValueError('Invalid material graph')


def fields(value: object, needed: tuple[str, ...], optional: tuple[str, ...] = ()) -> dict:
    require(isinstance(value, dict) and set(needed) <= set(value) <= {*needed, *optional})
    return value


def finite(value: object, low: float = -1e6, high: float = 1e6) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and low <= value <= high


def words(value: object, most: int = 100) -> bool:
    return isinstance(value, str) and 0 < len(value) <= most


def color(value: object) -> bool:
    return isinstance(value, str) and HEX.fullmatch(value) is not None


def valid_value(spec: dict, name: str, value: object) -> bool:
    if name in spec.get('options', {}):
        return isinstance(value, str) and value in spec['options'][name]
    if spec.get('stops') and name == 'stops':
        return (isinstance(value, list) and 2 <= len(value) <= LIMITS['stops']
                and all(isinstance(stop, list) and len(stop) == 2 and finite(stop[0], 0, 1) and color(stop[1]) for stop in value)
                and all(a[0] <= b[0] for a, b in zip(value, value[1:])))
    kind, *rest = spec['in'].get(name, ['none'])
    if kind == 'number':
        return finite(value, rest[1], rest[2])
    if kind == 'vector':
        return isinstance(value, list) and len(value) == 3 and all(finite(one, rest[1], rest[2]) for one in value)
    return kind == 'color' and color(value)


def check_nodes(nodes: list) -> dict[str, dict]:
    kinds: dict[str, dict] = {}
    for node in nodes:
        fields(node, ('id', 'kind', 'at', 'values'))
        require(words(node['id']) and node['id'] not in kinds and isinstance(node['kind'], str) and node['kind'] in KINDS)
        spec = KINDS[node['kind']]
        require(isinstance(node['at'], list) and len(node['at']) == 2 and all(finite(one, -100000, 100000) for one in node['at']))
        require(isinstance(node['values'], dict) and all(valid_value(spec, name, value) for name, value in node['values'].items()))
        kinds[node['id']] = spec
    require(sum(node['kind'] == 'surface' for node in nodes) == 1)
    return kinds


def check_links(links: list, kinds: dict[str, dict]) -> set[tuple[str, str]]:
    taken: set[tuple[str, str]] = set()
    after: dict[str, list[str]] = {name: [] for name in kinds}
    waiting = dict.fromkeys(kinds, 0)
    for link in links:
        fields(link, ('from', 'to'))
        for end in (link['from'], link['to']):
            require(isinstance(end, list) and len(end) == 2 and all(words(one) for one in end) and end[0] in kinds)
        source, target = link['from'], tuple(link['to'])
        require(source[1] in kinds[source[0]]['out'] and target[1] in kinds[target[0]]['in'] and target not in taken)
        taken.add(target)
        after[source[0]].append(target[0])
        waiting[target[0]] += 1
    ready, seen = [name for name, count in waiting.items() if not count], 0
    while ready:
        seen += 1
        for name in after[ready.pop()]:
            waiting[name] -= 1
            if not waiting[name]:
                ready.append(name)
    require(seen == len(kinds))
    return taken


def check_controls(controls: list, kinds: dict[str, dict]) -> None:
    for item in controls:
        fields(item, ('name', 'node', 'input'), ('stop', 'min', 'max'))
        require(words(item['name'], 60) and words(item['node']) and words(item['input']) and item['node'] in kinds)
        spec = kinds[item['node']]
        if spec.get('stops') and item['input'] == 'stops':
            require(type(item.get('stop')) is int and 0 <= item['stop'] < LIMITS['stops'])
        else:
            require('stop' not in item and spec['in'].get(item['input'], [''])[0] in ('number', 'color'))
        require(all(finite(item[key]) for key in ('min', 'max') if key in item))


def slots(nodes: list, taken: set[tuple[str, str]]) -> int:
    """How much room its numbers and colours take in the shader."""
    numbers = wholes = 0
    for node in nodes:
        spec = KINDS[node['kind']]
        for name, entry in spec['in'].items():
            if (node['id'], name) not in taken:
                numbers += entry[0] == 'number'
                wholes += entry[0] in ('vector', 'color')
        if spec.get('stops'):
            wholes += len(node['values'].get('stops', [0, 1]))
    return wholes + math.ceil(numbers / 4)


def valid_graph(value: object) -> dict:
    graph = fields(value, ('nodes', 'links', 'controls'))
    for name in ('nodes', 'links', 'controls'):
        require(isinstance(graph[name], list) and len(graph[name]) <= LIMITS[name])
    kinds = check_nodes(graph['nodes'])
    taken = check_links(graph['links'], kinds)
    check_controls(graph['controls'], kinds)
    require(slots(graph['nodes'], taken) <= LIMITS['slots'])
    return graph
