"""Local pure decisions for Shopify and Mellojoy POPUP. No credentials or network."""
import json
import math
SZ = {'xs':'xsmall','s':'small','m':'medium','l':'large','xl':'xlarge','xxl':'xxlarge','2xl':'xxlarge','xxxl':'xxxlarge','3xl':'xxxlarge'}
def units(s):
    b=s.encode('utf-16-le','surrogatepass')
    return [b[i]+256*b[i+1] for i in range(0,len(b),2)]
def near(a,b):
    a,b=units(a),units(b)
    if abs(len(a)-len(b))>1:return False
    i=j=diff=0
    while i<len(a) and j<len(b):
        if a[i]==b[j]:i+=1;j+=1;continue
        diff+=1
        if diff>1:return False
        if len(a)>len(b):i+=1
        elif len(b)>len(a):j+=1
        else:i+=1;j+=1
    return diff+(len(a)-i)+(len(b)-j)<=1
def match(text,words):
    flat=text.replace(' ','');tokens=text.split(' ')
    return bool(words) and all(w in text or w in flat or (len(units(w))>=5 and any(near(x,w) for x in tokens)) for w in words)
def color(v,w):return v==w or w in v or w.replace(' ','') in v.replace(' ','')
def size(v,w):
    if not w or v==w or (w in SZ and v==SZ[w]):return True
    inner=v.split('(',1)[1].split(')',1)[0] if '(' in v and ')' in v.split('(',1)[1] else ''
    if inner and (inner==w or (inner in SZ and w in SZ and SZ[inner]==SZ[w])):return True
    return v.split('(',1)[0]==w
def pick(pool,r):
    if not 0<=r<1:raise ValueError('Invalid random value')
    return pool[int(r*len(pool))] if pool else None
def policy(op,d):
    if op=='health':return True
    if op=='shop_matches':return [[match(t,q) for t in d['texts']] for q in d['queries']]
    if op=='variant':
        vs=d['variants'];indices=list(range(len(vs)));colors=d['colors']
        if colors:
            if d['hasColor']:
                filtered=[]
                for group in colors:
                    filtered=[i for i in indices if any(color(vs[i]['color'],w) for w in group)]
                    if any(vs[i]['ok'] for i in filtered):break
                indices=filtered
            elif not any(color(d['text'],w) for g in colors for w in g):return None
        avail=[i for i in indices if vs[i]['ok']]
        if d['sizes'] is None:return pick(avail,d['random'])
        for group in d['sizes']:
            hit=[i for i in avail if any(size(vs[i]['size'],w) for w in group)]
            if hit:return pick(hit,d['random'])
        return None
    if op=='pick_id':
        ids=d['ids'];avail=[x for x in ids if x['listed'] and x['available']]
        if avail:return pick(avail,d['random'])['id']
        last=max([0]+[x['at'] for x in ids])
        if d['now']-last<1500:return next(x['id'] for x in ids if x['at']==last)
        return pick([x for x in ids if not x['listed']] or ids,d['random'])['id']
    if op=='days':
        if not d['wanted']:return d['dates']
        out=[]
        for date in d['dates']:
            try:m,day=int(date[5:7]),int(date[8:10])
            except ValueError:continue
            if any(day==w['d'] and (not w['m'] or m==w['m']) for w in d['wanted']):out.append(date)
        for n,i in enumerate(range(len(out)-1,0,-1)):
            j=int(d['randoms'][n]*(i+1));out[i],out[j]=out[j],out[i]
        return out
    if op=='slots':
        def free(t):
            row=next((x for x in (d['rows'] or []) if x['time']==t),None)
            return row is None or (row['open'] and not row['full'] and not row['past'] and not row['drawn'] and (row['remaining'] is None or row['remaining']>0))
        prio=d['prio'];all_=d['times']
        is_number=lambda x:isinstance(x,(int,float)) and not isinstance(x,bool)
        ranked=sorted([t for t in all_ if is_number(prio.get(t))],key=lambda t:prio[t])
        normal=[t for t in all_ if prio.get(t) is None]
        return [t for t in ranked+normal if free(t)]
    raise ValueError('Unknown policy')
def policy_json(payload):
    task=json.loads(payload);op=task['op'];data=task.get('data',{})
    if op=='audit':
        source=data['source'];r=data['result'];d=data['input']
        if source=='shop_matches':valid=isinstance(r,list) and len(r)==len(d['queries']) and all(isinstance(row,list) and len(row)==len(d['texts']) and all(type(x) is bool for x in row) for row in r)
        elif source=='variant':valid=r is None or (type(r) is int and 0<=r<len(d['variants']))
        elif source=='pick_id':valid=r in [x['id'] for x in d['ids']]
        elif source in ('days','slots'):valid=isinstance(r,list) and all(x in d['dates' if source=='days' else 'times'] for x in r)
        else:valid=False
        if not valid:raise ValueError('Invalid decision')
        result=True
    else:result=policy(op,data)
    return json.dumps(result,ensure_ascii=False,allow_nan=False)
