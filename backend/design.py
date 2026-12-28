"""Reads a fitted design (from src/conform.js) for the exporters. No CAD, no other modules.

Every post, chamber and pedestal base is an entry in `components`; every foot names its component by index in `part`.
`straps` are the free ones, belonging to no component and round at both ends.
"""
import json, math
import numpy as np


def upgrade(d):
    """Version 1 kept the one headpost in `pose`. Older files in output/ still have that."""
    if d.get('version', 1) != 1:
        return d
    P, q = d['params'], d['pose']
    A, X, t = np.array(q['axis'], float), np.array(q['xref'], float), math.radians(q.get('postTurn', 0))
    r = P['hubDiameter'] / 2
    post = {'type': 'post', 'label': 'headpost 1', 'base': q['centre'], 'axis': q['axis'], 'turn': q.get('postTurn', 0),
            'xref': (math.cos(t) * X + math.sin(t) * np.cross(A, X)).tolist(), 'radius': r, 'bore': 0, 'height': P['hubHeight'],
            'wall': [[r, P['hubHeight']]], 'screwAxes': [], 'attached': True, 'fit': d.get('hubFit') or {'penetration': 0, 'bridgedFraction': 0}}
    rest = d.get('components', [])
    feet = [{**f, 'label': f.get('label', f'foot {i + 1}'), 'part': 0 if f.get('part') is None else f['part'] + 1} for i, f in enumerate(d['feet'])]
    return {**{k: v for k, v in d.items() if k not in ('pose', 'hubFit')}, 'version': 2, 'components': [post, *rest], 'feet': feet,
            'pieces': d.get('pieces', 1 + sum(not c['attached'] for c in rest))}


def read(path):
    with open(path) as f:
        return upgrade(json.load(f))


def posts(d):
    return [c for c in d['components'] if c['type'] == 'post']


def others(d):
    """Chambers and pedestal bases."""
    return [c for c in d['components'] if c['type'] != 'post']


def frame(c):
    """Base point, axis, and the two directions across it."""
    b, a, x = (np.array(c[k], float) for k in ('base', 'axis', 'xref'))
    return b, a, x, np.cross(a, x)


def feet_of(d, c):
    return [f for f in d['feet'] if d['components'][f['part']] is c]


def halves(f):
    """A free strap as two feet that start at its middle, one each way."""
    one = {'label': f['label'], 'part': None, 'origin': f['point'], 'side': f['side'], 'holes': []}
    return [{**one, 'dir': [-x for x in f['dir']], 'endCentre': f['startCentre'], 'endAxis': f['startAxis']},
            {**one, 'dir': f['dir'], 'endCentre': f['endCentre'], 'endAxis': f['endAxis']}]


def outlines(d):
    """Everything a strap covers, as feet with one round end: the components' own, then the halves of the free ones."""
    return d['feet'] + [h for f in d.get('straps', []) for h in halves(f)]


def all_straps(d):
    return d['feet'] + d.get('straps', [])


def screws(d):
    return [h for f in all_straps(d) for h in f['holes']]


def start(f, d):
    """Point on the axis of its component that a foot starts from."""
    if f['part'] is None:
        return np.array(f['origin'], float)
    c = d['components'][f['part']]
    return np.array(c['base'] if c['type'] == 'post' else f['origin'], float)


def tail(f, d):
    """How far a foot reaches back past that axis: far enough to be buried, corners included."""
    if f['part'] is None:
        return 1.0                                    # the two halves overlap
    c = d['components'][f['part']]
    return min(2.0, 0.8 * math.sqrt(max(0.0, c['radius'] ** 2 - (d['params']['footWidth'] / 2) ** 2)))


def near(comps, pts, margin):
    """Which points lie within `margin` of any of these components (their openings included)."""
    out = np.zeros(len(pts), bool)
    for c in comps:
        b, a, _, _ = frame(c)
        z = (pts - b) @ a
        out |= (np.linalg.norm(pts - b - np.outer(z, a), axis=1) < c['radius'] + margin) & (z > -c['radius'] - 8)
    return out


def rim(d, c):
    """Points of the underside below a component, and a little round it."""
    b, a, _, _ = frame(c)
    pts = np.array(d['patch']['bottom'], float)
    rel = pts - b
    z = rel @ a
    return pts[(np.linalg.norm(rel - np.outer(z, a), axis=1) < c['radius'] + 1) & (z > -c['radius'] - 8)]


def sunk(d, c):
    """How far below its base point a post has to start to reach the skull all round."""
    b, a, _, _ = frame(c)
    return 1 + max(0.0, float(((b - rim(d, c)) @ a).max()))
