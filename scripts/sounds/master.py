"""raw/*.f32 -> out/*.wav + *.ogg: trim start, 20 Hz high-pass, level per sound, fade, true-peak check."""
import numpy as np, glob, os, subprocess, json
from scipy.signal import butter, sosfilt, resample_poly
from scipy.io import wavfile
SR=48000
LEN=dict(ignition=1.5,handshake=.4,precision=.05,selector=.17,shift=.14,resolution=1.9,reveal=.7,detent=.02,attention=.95,sync=.6)
# loudest-100-ms level target (K-ish weighted dB), so taps sit far under the startup and the warning is loudest
TGT=dict(ignition=-17,handshake=-19,precision=-29,selector=-25,shift=-21,resolution=-18,reveal=-24,detent=-32,attention=-14,sync=-24)
hp=butter(2,120,'hp',fs=SR,output='sos'); dc=butter(2,28,'hp',fs=SR,output='sos')
def loud(x):
    y=sosfilt(hp,np.vstack([np.zeros((4800,2)),x,np.zeros((4800,2))]),axis=0); p=(y**2).mean(1); c=np.cumsum(p); return 10*np.log10(((c[4800:]-c[:-4800])/4800).max()+1e-12)
rows=[]
for f in sorted(glob.glob('raw/*.f32')):
    s,n=os.path.basename(f)[:-4].split('-'); x=np.fromfile(f,'<f4').reshape(-1,2).astype(float); rawpk=abs(x).max()
    x=sosfilt(dc,x,axis=0); on=np.argmax(abs(x).max(1)>abs(x).max()*0.004); x=x[max(0,on-24):][:int(LEN[n]*SR)]
    g=10**((TGT[n]-loud(x))/20); x=x*g
    k=min(int(.25*len(x)),int(.12*SR)); x[-k:]*=(np.cos(np.linspace(0,np.pi,k))[:,None]+1)/2; x[:12]*=np.linspace(0,1,12)[:,None]
    tp=abs(resample_poly(x,4,1,axis=0)).max(); lim=10**(-1.5/20); cut=0
    if tp>lim: cut=20*np.log10(lim/tp); x*=lim/tp; tp=lim
    wavfile.write(f'out/{s}-{n}.wav',SR,(np.clip(x,-1,1)*32767).round().astype('<i2'))
    subprocess.run(['ffmpeg','-v','error','-y','-i',f'out/{s}-{n}.wav','-c:a','libvorbis','-q:a','5',f'out/{s}-{n}.ogg'],check=True)
    X=abs(np.fft.rfft(x.mean(1)*np.hanning(len(x)),65536))**2; fr=np.fft.rfftfreq(65536 if len(x)<65536 else 65536,1/SR); 
    phone=X[(fr>400)].sum()/X.sum(); cen=(X*fr).sum()/X.sum(); mono=(x.mean(1)**2).sum()/((x**2).mean(1).sum()+1e-12)
    sp=loud(sosfilt(butter(4,450,'hp',fs=SR,output='sos'),x,axis=0)); env=np.sqrt(np.convolve((x**2).mean(1),np.ones(48)/48,'same')); att=np.argmax(env>env.max()*.5)/48
    rows.append([s,n,round(len(x)/SR*1000),round(20*np.log10(tp),1),round(loud(x),1),round(cut,1),round(sp-TGT[n],1),round(cen),round(phone*100),round(mono*100),round(att),os.path.getsize(f'out/{s}-{n}.ogg')])
print('set name ms truePk loud100 limited speakerLoss centroid %>400Hz mono% attackms oggB')
for r in rows: print(*r)
json.dump(rows,open('check.json','w'))
