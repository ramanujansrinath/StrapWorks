import trimesh,numpy as np
import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
m=trimesh.load('reference/original_pedestal_stand.stl')
def circ(p):
    A=np.c_[2*p,np.ones(len(p))];s=np.linalg.lstsq(A,(p**2).sum(1),rcond=None)[0]
    r=np.sqrt(s[2]+s[0]**2+s[1]**2);return s[:2],r,np.abs(np.linalg.norm(p-s[:2],axis=1)-r).max()
fig,ax=plt.subplots(1,2,figsize=(18,9))
for z in [.02,.2,.34,.5,.8,1.2,1.6,1.7,2.5,3.5,4.7]:
    s=m.section([0,0,1],[0,0,z]);print('z',z)
    for l in s.discrete:
        p=l[:,:2]
        if z in(.02,1.6,3.5): ax[0].plot(*p.T,label=f'{z}')
        q=p[:-1];c,r,e=circ(q)
        if e<.05: print('  circ c',c.round(3),'d',round(2*r,3),'R',round(np.hypot(*c),3),'ang',round(np.degrees(np.arctan2(c[1],c[0])),1),'err',round(e,4))
        else: print('  loop n',len(q),'ext',np.ptp(q,axis=0).round(2),'maxR',np.hypot(*q.T).max().round(3))
ax[0].axis('equal')
s=m.section([1,0,0],[0,0,0])
for l in s.discrete: ax[1].plot(l[:,1],l[:,2])
ax[1].axis('equal');plt.savefig('reference/measure.png',dpi=60)
