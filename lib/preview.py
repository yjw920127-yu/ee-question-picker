"""Convert EE paragraph objects to a formula tree."""
import copy

def _to_eq(t):
    """wsd.py text record -> eqparse-style line dict for eq2latex"""
    text = []; objs = []
    om = {o['at']: o for o in t['objs']}
    for i, c in enumerate(t['chars']):
        if 4 <= c <= 8:
            text.append('\x08'); objs.append(_obj_to_eq(om[i]))
        else: text.append(chr(c))
    return {'text': ''.join(text), 'objs': objs}

def _obj_to_eq(o):
    t = o['type']; e = {'type': t, 'style': o.get('style'), 'A': o.get('flags', 0)}
    e['slots'] = [{'fl': sl['w1c'], 'lines': [_to_eq(l) for l in sl['lines']]} for sl in o.get('slots', [])]
    if t == 0x21: e['a'] = o['flags'] & 0xff; e['b'] = o['flags'] >> 8
    if t == 0x22:
        e['chars'] = chr(o['wc']) + o['acc'][:-1]; e['acc'] = ord(o['acc'][-1]) if o['acc'] else 0
    if t == 0x18: e['name'] = o.get('fname', ''); e['scale'] = o.get('f58', 1.0)
    return e

def para_latex(p, skip_styles=()):
    import eq2latex
    q = copy.deepcopy(p)
    keep = [i for i, (c, s) in enumerate(zip(q['chars'], q['styles'])) if not (s is not None and s in skip_styles)]
    objs = {o['at']: o for o in q['objs']}
    nc, ns, no = [], [], []
    for i in keep:
        c = q['chars'][i]
        if 4 <= c <= 8:
            o = objs[i]
            if o['name'] in ('CvsAnchor', 'Embedder', 'Choice', 'ChoiBox', 'BlankBox', 'BookMark'):
                if o['name'] == 'BlankBox': nc.append(ord('▁')); ns.append(0)
                continue
            o = dict(o); o['at'] = len(nc); no.append(o)
        nc.append(c); ns.append(q['styles'][i])
    q['chars'], q['styles'], q['objs'] = nc, ns, no
    return eq2latex.L(_to_eq(q))
