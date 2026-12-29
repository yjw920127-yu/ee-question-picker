"""Represent supported inline equation objects as LaTeX for preview."""
CH={'×':r'\times ','⋅':r'\cdot ','·':r'\cdot ','≤':r'\leq ','≥':r'\geq ','⩽':r'\leqslant ','⩾':r'\geqslant ','≠':r'\neq ','∈':r'\in ','∉':r'\notin ',
'⊆':r'\subseteq ','⊇':r'\supseteq ','⊊':r'\subsetneqq ','⫋':r'\subsetneqq ','⊂':r'\subset ','⊃':r'\supset ','∩':r'\cap ','∪':r'\cup ','∅':r'\varnothing ','Ø':r'\varnothing ',
'π':r'\pi ','∞':r'\infty ','→':r'\to ','⇒':r'\Rightarrow ','⇔':r'\Leftrightarrow ','⟺':r'\Leftrightarrow ','∴':r'\therefore ','∵':r'\because ',
'…':r'\ldots ','⋯':r'\cdots ','∣':r'\mid ','△':r'\triangle ','∠':r'\angle ','⊥':r'\perp ','∥':r'\parallel ','//':r'\parallel ','°':r'^{\circ}','±':r'\pm ','∓':r'\mp ',
'∀':r'\forall ','∃':r'\exists ','ℝ':r'\mathbf{R}','ℕ':r'\mathbf{N}','ℤ':r'\mathbf{Z}','ℚ':r'\mathbf{Q}','ℂ':r'\mathbf{C}','≈':r'\approx ','≌':r'\cong ','∽':r'\sim ','∼':r'\sim ',
'α':r'\alpha ','β':r'\beta ','γ':r'\gamma ','δ':r'\delta ','ε':r'\varepsilon ','θ':r'\theta ','λ':r'\lambda ','μ':r'\mu ','ξ':r'\xi ','ρ':r'\rho ','σ':r'\sigma ','τ':r'\tau ','φ':r'\varphi ','ϕ':r'\phi ','ω':r'\omega ','η':r'\eta ','ζ':r'\zeta ','ν':r'\nu ','κ':r'\kappa ','ψ':r'\psi ','χ':r'\chi ',
'Δ':r'\Delta ','Ω':r'\Omega ','Σ':r'\Sigma ','Φ':r'\Phi ','Γ':r'\Gamma ','Λ':r'\Lambda ','Π':r'\Pi ','Θ':r'\Theta ',
'⟨':r'\langle ','⟩':r'\rangle ','⌊':r'\lfloor ','⌋':r'\rfloor ','⌈':r'\lceil ','⌉':r'\rceil ','‖':r'\| ','∘':r'\circ ',
'★':r'\star ','⋆':r'\star ','✓':r'\checkmark ','□':r'\square ','■':r'\blacksquare ','▲':r'\blacktriangle ','ℓ':r'\ell ','≡':r'\equiv ',
'∖':r'\setminus ','↦':r'\mapsto ','↔':r'\leftrightarrow ','←':r'\leftarrow ','⇐':r'\Leftarrow ','⇏':r'\nRightarrow ','⊙':r'\odot ','÷':r'\div ',
'⟹':r'\Longrightarrow ','¬':r'\neg ','∧':r'\land ','∨':r'\lor ','≢':r'\not\equiv ','⊄':r'\not\subset ','⊈':r'\nsubseteq ','∦':r'\nparallel ',
'∤':r'\nmid ','∗':r'\ast ','≅':r'\cong ','∝':r'\propto ','∂':r'\partial ','∇':r'\nabla ','⊕':r'\oplus ','⊗':r'\otimes ','∋':r'\ni ',
'ϵ':r'\epsilon ','ϑ':r'\vartheta ','ϱ':r'\varrho ','ς':r'\varsigma ','ι':r'\iota ','υ':r'\upsilon ','Ξ':r'\Xi ','Ψ':r'\Psi ','Υ':r'\Upsilon ',
'⋂':r'\bigcap ','⋃':r'\bigcup ','∮':r'\oint ','∄':r'\nexists ','≪':r'\ll ','≫':r'\gg ','≃':r'\simeq ','⋮':r'\vdots ','⋱':r'\ddots ',
'↑':r'\uparrow ','↓':r'\downarrow ','↗':r'\nearrow ','↘':r'\searrow ','∙':r'\bullet ','ℏ':r'\hbar ','∁':r'\complement ','≮':r'\not< ',
'≯':r'\not> ','≰':r'\not\leq ','≱':r'\not\geq ','⊅':r'\not\supset ','⊉':r'\not\supseteq ','≁':r'\not\sim ','≇':r'\not\cong ','⊋':r'\supsetneqq ',
'∑':r'\sum ','∏':r'\prod ','∫':r'\int ','√':r'\surd ','′':"'",'″':"''",'{':r'\{','}':r'\}','$':r'\$','%':r'\%','#':r'\#','&':r'\&','_':r'\_','^':r'\hat{}','~':r'\sim ','\x09':' ','−':'-','＋':'+','－':'-','＝':'='}
FENCE={0x00:'.',0x11:r'\{',0x91:r'\}',0x22:'[',0xa2:']',0x44:'(',0xc4:')',0x35:'|',0xb5:'|',0x36:r'\|',0xb6:r'\|',0x38:r'\langle',0xb8:r'\rangle',0x2a:r'\lfloor',0xaa:r'\rfloor',0x2b:r'\lceil',0xab:r'\rceil'}
ACC22={0xf029:r'\vec',0xf026:r'\bar',0xf027:r'\hat',0xf028:r'\tilde',0xf023:r'\dot'}
ACC14={0x4011:r'\overrightarrow',0x4021:r'\overrightarrow',0x3001:r'\overline',0x3002:r'\overline',0x1001:r'\widehat',0x1002:r'\widetilde',0x1003:r'\overset{\frown}',0xb001:r'\underline',0x2001:r'\underline'}
FN={'sin','cos','tan','cot','sec','csc','log','lg','ln','exp','lim','max','min','sup','inf','arcsin','arccos','arctan','sinh','cosh','tanh','det','gcd','deg','arg','dim','ker'}
SPACE={0x2001:r'\quad ',0x2002:r'\enspace ',0x2004:r'\ ',0x2005:r'\;',0x00a0:'~',0xef01:r'\,',0xef02:r'\:',0xef03:r'\;',0xef04:r'\;',0xef05:r'\quad ',0xef06:r'\quad ',0xef07:r'\ ',0xef08:r'\ ',0xef0a:r'\ ',0x2009:r'\,',0x200b:'',0x3000:r'\quad '}
import re
def is_cjk(ch): o=ord(ch); return 0x3000<=o<=0x9fff or 0xff00<=o<=0xffef
def esc(ch):
    if ch in CH: return CH[ch]
    o=ord(ch)
    if o in SPACE: return SPACE[o]
    if 0xe000<=o<=0xf8ff: return r'\text{<U+%04X>}'%o
    return ch
FNRE=re.compile(r'(?<![\\A-Za-z])(arcsin|arccos|arctan|sin|cos|tan|cot|lg|ln|log|max|min|lim|exp)(?![A-Za-z])')
LIMNAMES={'lim','max','min','sup','inf','limsup','liminf','det','gcd','Pr'}   # names with limits (TeX): a side script needs \nolimits
LIMNAME=re.compile(r'(?<![\\A-Za-z])(lim|max|min)$')
def is_script(o):
    """script object without a base slot (attaches to whatever precedes it)"""
    return o.get('type')==0x16 and not o.get('A',0)&0x10
def ends_in_script(o):
    """the decoded LaTeX of o ends in a plain ^{..} / _{..}: a following script object must not merge into it ({} keeps
    the two scripts apart, the EE picture of two script objects one after the other)"""
    t=o.get('type'); A=o.get('A',0)
    if t==0x16 and A&0x10 and A&0x200: return (A&0xf0) not in (0x50,0x90,0xd0)   # \overset{}{} ends in a group; limits: is_limits
    return t==0x16 or (t==0x18 and A&0xc00)
def is_limits(o):
    """0x16 with a base drawn as \\mathop{..}\\limits_{..}: a following script hangs on the whole object in EE
    ({\\mathop{\\lim}\\limits_{x}}^{2}); appended bare it would become a second (upper) limit"""
    A=o.get('A',0)
    return o.get('type')==0x16 and bool(A&0x10) and bool(A&0x200) and (A&0xf0) in (0x90,0xd0)
def is_scriptlike(o):
    """a script object without a base or a prime (0x21): attaches to whatever precedes it"""
    return is_script(o) or o.get('type')==0x21
def fence_merge(prev, o):
    """an invisible fence 13|0 whose content ends in a script object of the kind o has: EE draws o's script at the SAME
    level as that inner script ({x^2}^3 -> x^{23}, EE 1024) -- decoded as what EE shows (x^{2}{}^{3}), so the round-trip
    gate sees the change even without latex2ee's same_kind_script guard"""
    if prev.get('type')!=0x13 or prev.get('A',0)!=0 or not is_script(o): return None
    lines=prev['slots'][0]['lines']
    if len(lines)!=1 or '\x09' in lines[0]['text'] or not lines[0]['text'].endswith('\x08') or not lines[0]['objs']: return None
    last=lines[0]['objs'][-1]; A=last.get('A',0); B=o.get('A',0)
    if last.get('type')!=0x16 or A&0x10: return None
    if (B&0x40 and A&0x40) or (B&0x80 and A&0x80): return L(lines[0])+'{}'
    return None
def L(ln, ctx=None, tab=' '):
    out=[];oi=0; buf=''; cjk=''; prev_script=prev_limits=False; prev_obj=None
    def flush():
        nonlocal buf,cjk
        if cjk: out.append(r'\text{%s}'%cjk); cjk=''
        if buf: out.append(FNRE.sub(lambda m:'\\'+m.group(1)+' ',buf)); buf=''
    for ch in ln['text']:
        if ch=='\x08':
            o=ln['objs'][oi]; oi+=1
            sl=is_scriptlike(o)
            # a side script / prime right after a \lim-type name drawn as letters (lim / max / min) or as a Func object
            # without scripts: \nolimits says it is a SIDE script -- bare '\lim^{..}_{..}' would read as limits above /
            # below (round 7: the round-trip gate must see an encoder that put \lim\limits^{'}_{x} at the side)
            nolim=sl and not cjk and LIMNAME.search(buf) is not None
            flush()
            if nolim: out.append(r'\nolimits ')
            elif sl and prev_obj is not None:
                if prev_obj.get('type')==0x18 and prev_obj.get('name') in LIMNAMES and not (prev_obj.get('A',0)>>8)&0xc:
                    out.append(r'\nolimits ')
                elif prev_limits or prev_obj.get('type')==0x19:
                    # a script after a limits object / a big operator hangs on the whole object in EE
                    # ({\mathop{\lim}\limits_{x}}^{2}, {\sum_{i}}'); appended bare it would become a limit
                    out[-1]='{%s}'%out[-1]
                else:
                    fm=fence_merge(prev_obj, o)
                    if fm is not None: out[-1]=fm
            # two consecutive script objects are NOT one stacked script: x_{1}{}^{2} (separate objects) vs x_{1}^{2}
            # (one 0x16 A=..c2 object), \log_{2}{}^{2} (Func sub + script) vs \log_2^2 -- the empty group keeps the
            # decoded LaTeX (and the regression canon) apart
            if prev_script and is_script(o): out.append('{}')
            out.append(O(o)); prev_script=ends_in_script(o); prev_limits=is_limits(o); prev_obj=o
            continue
        prev_script=prev_limits=False; prev_obj=None
        if is_cjk(ch):
            if buf: 
                c=cjk; cjk=''; flush(); cjk=c
            cjk+=ch
        else:
            if cjk:
                b=buf; buf=''; flush(); buf=b
            if ch=='\x09': buf+=tab; continue
            if ch=='\u0338': buf=buf.rstrip(); buf=re.sub(r'(\\[A-Za-z]+ ?|.)$', lambda m:'\\not'+('' if m.group(1).startswith('\\') else ' ')+m.group(1), buf); continue
            buf+=esc(ch)
    flush()
    return ''.join(out)
def rows(rs):
    """rows joined by \\\\ ; a row starting with [ or * gets {} first: '\\\\ [0,1]' would be a row gap / \\\\* for LaTeX's
    array (formula_check.C.row_end: the readback must be read the same way by every TeX)"""
    return r' \\ '.join(('{}'+r if r.lstrip()[:1] in ('[','*') else r) for r in rs)
def S(o,i,env='array'):
    sl=o['slots'][i]
    if len(sl['lines'])==1 and env not in ('cases','aligned'): return L(sl['lines'][0])
    tab=' & ' if env in ('cases','aligned') else ' '
    body=rows(L(l,tab=tab) for l in sl['lines'])
    if env=='cases': return r'\begin{cases}%s\end{cases}'%body
    if env=='aligned': return r'\begin{aligned}%s\end{aligned}'%body
    return r'\begin{array}{l}%s\end{array}'%body
def matrix(o, env='array'):
    A=o['A']; R=(A>>4)&0xf; C=A&0xf
    cells=[S(o,i) for i in range(len(o['slots']))]
    rs=[' & '.join(cells[r*C:(r+1)*C]) for r in range(R)]
    al=''.join({0:'l',0x10:'c',0x20:'r'}.get(o['slots'][c]['fl'],'c') for c in range(C))
    head=r'\begin{%s}'%env+('{%s}'%al if env=='array' else '')
    return head+rows(rs)+r'\end{%s}'%env
def O(o):
    t=o['type']; A=o.get('A',0)
    if t==0x21:
        a,b=o['a'],o['b']
        return {1:'^{%d}'%a,2:'_{%d}'%a,3:"'"*a}.get(b,r'\text{[21:%d,%d]}'%(a,b))
    if t==0x22:
        acc=ACC22.get(o['acc'],r'\overset{?}')
        return acc+'{'+''.join(esc(c) for c in o['chars'])+'}'
    if t==0x27: return r'\quad '
    if t==0x10:  # answer blank
        inner=S(o,0) if o['slots'] else ''
        return r'\underline{\quad %s\quad}'%inner
    if t==0x11:
        f=r'\frac'
        return f+'{%s}{%s}'%(S(o,0),S(o,1))
    if t==0x12:
        if len(o['slots'])==2: return r'\sqrt[%s]{%s}'%(S(o,0),S(o,1))
        return r'\sqrt{%s}'%S(o,0)
    if t==0x13:
        l=FENCE.get(A>>8,'?'); r=FENCE.get(A&0xff,'?')
        # cases
        lines=o['slots'][0]['lines']
        if l==r'\{' and r=='.':
            if len(lines)==1 and lines[0]['text']=='\x08' and lines[0]['objs'][0]['type']==0x17:
                return matrix(lines[0]['objs'][0],'cases')
            if len(lines)>1 or '\x09' in lines[0]['text']: return S(o,0,'cases')
        if l=='.' and r=='.' and (len(lines)>1 or '\x09' in lines[0]['text']): return S(o,0,'aligned')
        body=S(o,0)
        return r'\left%s %s\right%s'%(l,body,r)
    if t==0x14:
        acc=ACC14.get(A,r'\overset{?}')
        return acc+'{%s}'%S(o,0)
    if t==0x15:
        if len(o['slots'])==2: return r'\xrightarrow[%s]{%s}'%(S(o,1),S(o,0))
        return r'\xrightarrow{%s}'%S(o,0)
    if t==0x16:
        n=len(o['slots']); i=0; base=''
        if A&0x10: base=S(o,0); i=1
        lo=A&0xf0
        if A&0x10 and not A&0x200:         # base slot + plain script (corpus 16|2052 e^{-x}, 16|2092 a_{1}): not over/under
            base='{%s}'%base
            if lo in (0x40,0x50,0x60): return base+'^{%s}'%S(o,i)
            if lo in (0x80,0x90,0xa0): return base+'_{%s}'%S(o,i)
            if lo in (0xc0,0xd0,0xe0): return base+'^{%s}_{%s}'%(S(o,i),S(o,i+1))
        if base.strip() in FN: base='\\'+base.strip()
        if lo in (0x90,):
            if base.strip() in ('\ufe38','︸'): return r'\underbrace{\hphantom{xx}}_{%s}'%S(o,i)
            return r'\mathop{%s}\limits_{%s}'%(base,S(o,i))
        if lo in (0x50,):
            top=S(o,i)
            if top.strip() in ('⏜','⌢','⏜'): return r'\overset{\frown}{%s}'%base
            return r'\overset{%s}{%s}'%(top,base)
        if lo==0xd0: return r'\mathop{%s}\limits^{%s}_{%s}'%(base,S(o,i),S(o,i+1))
        if lo in (0x80,0xa0): return base+'_{%s}'%S(o,i)
        if lo in (0x40,0x60): return base+'^{%s}'%S(o,i)
        if lo in (0xc0,0xe0): return base+'^{%s}_{%s}'%(S(o,i),S(o,i+1))
        return base+r'\text{[16:%x]}'%A
    if t==0x17: return matrix(o)
    if t==0x18:
        nm=o['name']; s='\\'+nm+' ' if nm in FN else r'\operatorname{%s}'%nm
        if nm in LIMNAMES and A>>8&0xc: s='\\'+nm+r'\nolimits '      # Func-drawn \max^{2}: a side script, not a limit
        ss=[S(o,i) for i in range(len(o['slots']))]; fl=A>>8
        k=0
        if fl&0x8: s+='_{%s}'%ss[k]; k+=1
        if fl&0x4: s+='^{%s}'%ss[k]; k+=1
        while k<len(ss): s+=' '+ss[k]; k+=1
        return s
    if t==0x19:
        sym={0x0:r'\sum',0x9:r'\prod',0xc:r'\bigcup',0x1:r'\int'}.get((A>>12)&0xf,r'\sum')
        ss=[S(o,i) for i in range(len(o['slots']))]
        n=len(ss); k=0; sup=sub=body=None
        if A&0x500 and k<n: sup=ss[k]; k+=1
        if A&0xa00 and k<n: sub=ss[k]; k+=1
        if k<n: body=ss[k]; k+=1
        if not A&0xf00:            # legacy count-only layouts
            if n==3: sup,sub,body=ss
            elif n==2: sub,body=ss
            elif n==1: body=ss[0]
        out=sym
        if sub is not None: out+='_{%s}'%sub
        if sup is not None: out+='^{%s}'%sup
        if body is not None:
            # a summand slot that starts with a prime / script: {} keeps it off the operator (\sum_{i} 'a would make
            # the prime the operator's upper limit -- the EE picture is a side prime in the summand)
            if body.lstrip()[:1] in ("'",'^','_'): body='{}'+body
            out+=' '+body
        return out
    if t==0x1a:
        return r'\underbrace{%s}_{%s}'%(S(o,0),S(o,1))
    if t==0x1f: return r'\enclose{circle}{%s}'%S(o,0) if False else r'\textcircled{%s}'%S(o,0)
    return r'\text{[obj%x]}'%t
def para_latex(ln): return L(ln)
