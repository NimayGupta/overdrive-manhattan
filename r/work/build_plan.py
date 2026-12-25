from html import escape
from pathlib import Path
import re

root = Path(__file__).resolve().parent
source = {
    'VoxelMind': 'https://voxel-mind.com/',
    'Anywhere RPG': 'https://store.steampowered.com/app/5103870/Anywhere_RPG/',
    'Voyage': 'https://www.latitude.io/press',
    'Project Sovereign': 'https://amccolgan.itch.io/project-sovereign',
    'Project Sid': 'https://arxiv.org/abs/2411.00114',
    'Shadow of Mordor': 'https://media.gdcvault.com/gdc2015/GameNarrativeReview/Haque_Shadow%20of%20Morodor.pdf',
    'Where Winds Meet': 'https://store.steampowered.com/app/3564740/Where_Winds_Meet/',
    'Roblox': 'https://s27.q4cdn.com/984876518/files/content_files/Q3-2026-Earnings-Shareholder-Letter.pdf',
    'a16z Experiencemaxxing': 'https://a16z.com/newsletter/big-ideas-2027-part-2/',
    'Unreal World Partition': 'https://dev.epicgames.com/documentation/en-us/unreal-engine/world-partition-in-unreal-engine',
    'Unreal MassEntity': 'https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-mass-entity-in-unreal-engine',
    'Unreal Networking': 'https://dev.epicgames.com/documentation/en-us/unreal-engine/networking-overview-for-unreal-engine',
    'Qwen 0.8B': 'https://huggingface.co/Qwen/Qwen3.5-0.8B',
    'Qwen 2B': 'https://huggingface.co/Qwen/Qwen3.5-2B',
    'Qwen 4B': 'https://huggingface.co/Qwen/Qwen3.5-4B',
    'inZOI': 'https://store.steampowered.com/app/2456740/inZOI/',
    'llama.cpp': 'https://github.com/ggml-org/llama.cpp/blob/master/tools/completion/README.md',
}
pages = re.split(r'(?m)^(?=\d{2} \| )', (root / 'plan.txt').read_text(encoding='utf-8').strip())[1:]
assert len(pages) == 30
css = """
@page { size: Letter; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; color: #1b2731; font: 11.2pt/1.42 Georgia, serif; background: #e9eee9; }
.page { width: 8.5in; height: 10.96in; position:relative; margin: 0 auto; padding: .65in .80in .70in; background: white; break-after: page; }
.page:last-child { break-after: auto; }
.running { display:flex; justify-content:space-between; border-top: 3px solid #196656; padding-top: .14in; font: bold 9pt Arial; letter-spacing: 1.5px; color:#196656; }
h1 { font: bold 28pt/1.08 Georgia; margin: .28in 0 .22in; color:#112a2b; }
.cover h1 { font-size: 48pt; margin-bottom:.08in; }
.subtitle { color:#196656; font: 15pt Arial; margin-bottom:.28in; }
.intro { font-size: 12.6pt; line-height: 1.42; }
p { margin: 0 0 .13in; }
h2 { font: bold 10pt Arial; letter-spacing:.35px; margin: .18in 0 .045in; color:#196656; }
.sources { border-top: 1px solid #cad8d2; margin-top:.18in; padding-top:.10in; font: 9pt/1.4 Arial; }
a { color:#196656; text-decoration: underline; }
.foot { position:absolute; left:.80in; right:.80in; bottom:.39in; border-top:1px solid #cad8d2; padding-top:.1in; display:flex; justify-content:space-between; font: 9pt Arial; color:#536763; }
.index { display:grid; grid-template-columns:1fr 1fr; gap: .10in .20in; margin-top:.26in; border-top:1px solid #cad8d2; padding-top:.14in; font: 10pt/1.25 Arial; }
.index a { text-decoration:none; }
"""
index = [
    ('Vision and product scope', 2, '02–03'),
    ('Research and validation', 4, '04–05'),
    ('World, agents and multiplayer', 6, '06–12'),
    ('Local inference and benchmarks', 13, '13–15'),
    ('Phases and microphases', 16, '16–27'),
    ('Costs, verification and kickoff', 28, '28–30'),
]
html = ['<!doctype html><html lang="en"><meta charset="utf-8"><title>Living City Implementation Plan</title>',
        f'<style>{css}</style><body>']
for entry in pages:
    header, *lines = entry.strip().splitlines()
    number, part, title = header.split(' | ')
    cover = number == '01'
    html.append(f'<section id="p{int(number)}" class="page {"cover" if cover else ""}">')
    html.append(f'<div class="running"><span>LIVING CITY</span><span>{escape(part.upper())}</span></div>')
    html.append(f'<h1>{escape(title)}</h1>')
    if cover:
        html.append('<div class="subtitle">Game vision and implementation plan</div>')
    for i, line in enumerate(lines):
        if ' :: ' in line:
            label, body = line.split(' :: ', 1)
            if label == 'Sources':
                links = ', '.join(f'<a href="{source[name]}">{escape(name)}</a>' for name in body.split(', '))
                html.append(f'<div class="sources"><strong>References</strong><br>{links}</div>')
            else:
                html.append(f'<h2>{escape(label)}</h2><p>{escape(body)}</p>')
        else:
            html.append(f'<p class="{"intro" if i == 0 else ""}">{escape(line)}</p>')
    if cover:
        html.append('<nav class="index" aria-label="Contents">')
        html.extend(f'<a href="#p{page}">{label} · {range_}</a>' for label, page, range_ in index)
        html.append('</nav>')
    html.append(f'<footer class="foot"><span>Build plan &nbsp; / &nbsp; December 2026</span><span>{number} / 30</span></footer></section>')
html.append('</body></html>')
(root / 'plan.html').write_text('\n'.join(html), encoding='utf-8')
