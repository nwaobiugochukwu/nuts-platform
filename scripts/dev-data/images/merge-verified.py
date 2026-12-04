import json,sys
p=sys.argv[1]; add=json.loads(sys.argv[2])
try: v=json.load(open(p))
except Exception: v={}
for k,l in add.items():
    cur=v.setdefault(k,[])
    for x in l:
        if x not in cur: cur.append(x)
json.dump(v,open(p,'w'),indent=1)
print(sum(len(x) for x in v.values()),'accepted in',len([k for k in v if v[k]]),'types')
