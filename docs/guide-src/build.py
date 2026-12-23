import re, markdown, html, os
SRC=os.path.dirname(os.path.abspath(__file__)); REPO=os.path.abspath(os.path.join(SRC,'..','..'))
OUT=os.environ.get('GUIDE_OUT','/tmp/pdf'); os.makedirs(OUT,exist_ok=True); os.chdir(SRC)
spec=open(os.path.join(REPO,'docs/feature-spec-v0.4.md')).read()
spec=spec.split('\n',3)[3]  # drop title + byline
spec='# Part 6 · The v0.4 roadmap (specification)\n\n<div class="note"><b>Status:</b> <span class="b b-plan">PLANNED</span> unless marked built. This is the December 10 roadmap, kept for reference. Built since: intercooler efficiency (B8), the Coach tab and watch shift light (from A1), the launch timer and combined debrief (part of A3), the AI chat (Ask Your Z) and the PC viewer (ZLink Studio). The rest is still to do.</div>\n\n'+spec
F={'Match':'Match = 100 × (1 − min(1, e ÷ E<sub>0</sub>)<sup>1.3</sup>), &nbsp;E<sub>0</sub> = 800 rpm',
   'LQS':'LQS = 0.25·RPM + 0.35·Slip + 0.40·60ft − Bog',
   'eta':'η<sub>IC</sub> = (T<sub>comp out</sub> − T<sub>charge</sub>) ÷ (T<sub>comp out</sub> − T<sub>intake</sub>)',
   'Smoo':'Smooth = 0.40·S<sub>thr</sub> + 0.35·S<sub>brk</sub> + 0.25·S<sub>g</sub>'}
def lx(m):
    b=m.group(1)
    k='Match' if 'Match' in b else 'LQS' if 'LQS' in b else 'eta' if 'eta' in b else 'Smoo'
    return '\n<div class="formula">'+F[k]+'</div>\n'
spec=re.sub(r'```latex\n(.*?)\n```', lx, spec, flags=re.S)
spec=spec.replace('- [ ] ','- ')
p1=open('part1.md').read(); k=p1.index('# Part 3 ·'); p1=p1[:k]+open('gallery.md').read()+'\n\n'+p1[k:]
md=p1+'\n\n'+open('part2b.md').read()+'\n\n'+spec+'\n\n'+open('part4.md').read()
body=markdown.markdown(md, extensions=['tables','md_in_html','sane_lists'])
# wrap feature h3 blocks for page-break control, add ids for TOC
toc=[]; n=[0]
def hid(m):
    lvl, txt = m.group(1), m.group(2)
    n[0]+=1; i=f'h{n[0]}'
    if lvl in ('1','2'): toc.append((lvl, re.sub('<[^>]+>','',re.sub(r'<span class="b.*?</span>','',txt)).strip(), i))
    return f'<h{lvl} id="{i}">{txt}</h{lvl}>'
body=re.sub(r'<h([123])>(.*?)</h\1>', hid, body)
tochtml='<div class="toc"><h1 class="toch">Contents</h1>'+''.join(f'<div class="t{l}"><a href="#{i}">{html.escape(t)}</a></div>' for l,t,i in toc)+'</div>'
fonts=os.environ.get('GUIDE_FONTS',os.path.join(REPO,'node_modules/@expo-google-fonts'))
css=open('style.css').read().replace('FONTS',fonts)
cover=f'''<section class="cover">
<div class="cv-l">
<div class="logo"><svg width="34" height="42" viewBox="0 0 16 20"><path d="M10 1L2 11h5l-2 8 9-11H9z" fill="#F5B800"/></svg><span>ZLink</span></div>
<div class="cv-k">RZ34 TELEMETRY · COMPLETE FEATURE GUIDE</div>
<h1 class="cv-t">Everything ZLink<br>does, what real drives<br>proved, and what's next</h1>
<p class="cv-s">The 2025 Nissan Z telemetry app, its Galaxy Watch Ultra companion and ZLink Studio for the PC: Showroom, Drive and Telemetry views with the 3D twin, the Shift Coach, automatic trips with Drive sync, replay and analysis, VR30DDTT health, AI debriefs, wrist cues, and what eight real drives showed. Every feature is tagged proven in car, built, untested or planned.</p>
<div class="cv-m"><div><b>Car</b>2025 Nissan Z · 6MT</div><div><b>Phone</b>0.11 · build 202</div><div><b>Watch</b>1.1 · build 202</div><div><b>Studio</b>0.13 · build 70</div><div><b>Date</b>December 23, 2026</div><div><b>Adapter</b>OBDLink MX+</div></div>
</div>
<div class="cv-r"><img src="img/p-drive.jpg"><img class="cv-w" src="img/w-shiftnow.png"></div>
</section>'''
head=f'<!DOCTYPE html><html><head><meta charset="utf-8"><base href="file://{SRC}/"><style>{css}</style></head><body>'
open(os.path.join(OUT,'zlink.html'),'w').write(head+tochtml+'<main>'+body+'</main></body></html>')
open(os.path.join(OUT,'cover.html'),'w').write(head.replace('@page :first{margin:0}','@page{margin:0}')+cover+'</body></html>')
print(len(toc),'toc entries')
