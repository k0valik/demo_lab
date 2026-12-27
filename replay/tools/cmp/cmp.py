"""CS2 vs viewer side-by-side frames for the reference scenes.

usage: python tools/cmp/cmp.py <outdir> <scene>=<tick>,<tick>... [...]
       [--ref <dir>]     reference clips + scenes.json (default: replay/reference)
       [--exe <path>]    viewer to test (default: target/release/dust-replay[.exe] of THIS checkout)
       [--demo <path>]   Dust II .dem (default: $DUST_TEST_DEMO)
       [--ffmpeg <path>] ffmpeg binary (default: $FFMPEG, PATH, project build/ffmpeg)
       [--csgo <dir>]    CS2 game/csgo folder (default: viewer auto-detects Steam, including Snap)
       [--visible]       run on the current desktop instead of a hidden X display / hidden Windows desktop
       [--size WxH]      viewer window size (default: 1600x900)
       [--hidden-screen WxHx24] Xvfb screen size on Linux (default: from --size)
       [--no-cinema]     keep the viewer's own transport bars (default: hidden like CS2 demo_ui_mode 0)

Scenes come from <ref>/scenes.json (see cs2rec.js). "cam" scenes use the same fixed camera in both;
"player" scenes use that player's True view. CS2 frame for tick T = video frame T - start - 6.
Writes <outdir>/<scene>_<tick>.png (CS2 left, viewer right, half size), sheet_<scene>.png (all ticks
stacked) and the raw full-size frames cs2_<scene>_<tick>.png / shot_<scene>_<tick>.png.
Viewer windows run muted and capped at 60 FPS, hidden by hidden.ps1 on Windows or hidden.sh (Xvfb)
on Linux unless --visible is passed.
"""
import argparse
import json
import os
import platform
import shutil
import subprocess
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
REPLAY_ROOT = os.path.dirname(os.path.dirname(HERE))  # replay/
PROJECT_ROOT = os.path.dirname(REPLAY_ROOT)
OFFSET = 6
IS_WINDOWS = platform.system().lower().startswith('win')


def first_dust2_demo():
    demos_dir = os.path.join(PROJECT_ROOT, 'demos')
    if not os.path.isdir(demos_dir):
        return None
    try:
        for name in sorted(os.listdir(demos_dir)):
            if not name.lower().endswith('.dem'):
                continue
            probe = subprocess.run(
                [
                    'node',
                    '-e',
                    "const p=require(process.argv[1]);const h=p.parseHeader(process.argv[2]);console.log(h.map_name||'')",
                    os.path.join(PROJECT_ROOT, 'src', 'lib', 'parser.js'),
                    os.path.join(demos_dir, name),
                ],
                capture_output=True,
                text=True,
            )
            if probe.returncode == 0 and probe.stdout.strip() == 'de_dust2':
                return os.path.join(demos_dir, name)
    except OSError:
        pass
    return None


def find_ffmpeg(explicit):
    candidates = [
        explicit,
        os.environ.get('FFMPEG'),
        shutil.which('ffmpeg'),
        os.path.join(PROJECT_ROOT, 'build', 'ffmpeg', 'ffmpeg.exe' if IS_WINDOWS else 'ffmpeg'),
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    raise SystemExit('ffmpeg not found; pass --ffmpeg or set FFMPEG')


def parse_args():
    parser = argparse.ArgumentParser(description='Compare CS2 reference clips with the Rust 3D viewer')
    parser.add_argument('outdir')
    parser.add_argument('shots', nargs='+', help='scene=tick,tick,...')
    parser.add_argument('--ref', default=os.path.join(REPLAY_ROOT, 'reference'))
    parser.add_argument('--exe', default=None)
    parser.add_argument('--demo', default=os.environ.get('DUST_TEST_DEMO'))
    parser.add_argument('--ffmpeg', default=None)
    parser.add_argument('--csgo', default=None)
    parser.add_argument('--visible', action='store_true')
    parser.add_argument('--size', default='1600x900')
    parser.add_argument('--hidden-screen', default=None)
    parser.add_argument('--no-cinema', action='store_true')
    return parser.parse_args()


def main():
    args = parse_args()
    exe = os.path.abspath(
        args.exe
        or os.path.join(REPLAY_ROOT, 'target', 'release', 'dust-replay.exe' if IS_WINDOWS else 'dust-replay')
    )
    if not os.path.isfile(exe):
        raise SystemExit(f'viewer not found: {exe} (build with: cargo build --locked --release in replay/)')
    ref = os.path.abspath(args.ref)
    demo = os.path.abspath(args.demo or first_dust2_demo() or '')
    if not demo or not os.path.isfile(demo):
        raise SystemExit('Dust II demo not found; pass --demo or set DUST_TEST_DEMO')
    ffmpeg = find_ffmpeg(args.ffmpeg)
    out = os.path.abspath(args.outdir)
    os.makedirs(out, exist_ok=True)
    scenes_path = os.path.join(ref, 'scenes.json')
    if not os.path.isfile(scenes_path):
        raise SystemExit(f'missing reference scenes: {scenes_path}')
    scenes = {s['name']: s for s in json.load(open(scenes_path))}
    want = []
    for shot in args.shots:
        if '=' not in shot:
            raise SystemExit(f'expected scene=tick,tick,...: {shot}')
        name, ticks = shot.split('=', 1)
        if name not in scenes:
            raise SystemExit(f'unknown scene {name!r}; known: {", ".join(sorted(scenes))}')
        want.append((name, [int(t) for t in ticks.split(',') if t.strip()]))

    def viewer(extra_env, extra_args):
        env = dict(os.environ, DUST_MUTE='1', DUST_SHOTS=out, **extra_env)
        if not args.no_cinema:
            env['DUST_SHOT_CINEMA'] = '1'
        if args.csgo:
            env['CS2_GAME_DIR'] = os.path.abspath(args.csgo)
        cmd = [exe, demo, '--size', args.size, *extra_args]
        if not args.visible:
            if IS_WINDOWS:
                cmd = [
                    'powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
                    os.path.join(HERE, 'hidden.ps1'), *cmd,
                ]
            elif sys.platform.startswith('linux'):
                w, h = args.size.lower().split('x')
                screen = args.hidden_screen or f'{w}x{h}x24'
                env['DUST_HIDDEN_SCREEN'] = screen
                cmd = ['bash', os.path.join(HERE, 'hidden.sh'), *cmd]
        with open(os.path.join(out, 'viewer.log'), 'a') as log:
            subprocess.run(cmd, env=env, cwd=REPLAY_ROOT, stdout=subprocess.DEVNULL, stderr=log)

    cams = []
    for name, ticks in want:
        scene = scenes[name]
        video = os.path.join(ref, name, 'take0000', 'video.mp4')
        if not os.path.isfile(video):
            raise SystemExit(f'missing reference clip: {video}')
        for tick in ticks:
            frame = tick - scene['start'] - OFFSET
            subprocess.run(
                [
                    ffmpeg, '-v', 'error', '-y', '-i', video, '-vf',
                    f'select=eq(n\\,{frame})', '-vframes', '1',
                    os.path.join(out, f'cs2_{name}_{tick}.png'),
                ],
                check=True,
            )
        if 'cam' in scene:
            x, y, z, p, yw = scene['cam']
            # The spectated player (HUD) and the tick the recording started from (seek-dependent HUD).
            cams += [
                f'{name}_{t}={t}:{x},{y},{z},{p},{yw}:{scene.get("player", "")}:{scene["start"]}'
                for t in ticks
            ]
        else:
            viewer(
                {'DUST_SHOT_TICKS': ','.join(map(str, ticks)), 'DUST_SHOT_FROM': str(scene['start'])},
                ['--player', scene['player']],
            )
            for tick in ticks:
                src = os.path.join(out, f'shot_{tick}.png')
                if os.path.exists(src):
                    os.replace(src, os.path.join(out, f'shot_{name}_{tick}.png'))
    if cams:
        viewer({'DUST_SHOT_CAMS': ';'.join(cams)}, [])

    missing = []
    for name, ticks in want:
        rows = []
        for tick in ticks:
            a = Image.open(os.path.join(out, f'cs2_{name}_{tick}.png')).convert('RGB')
            bp = os.path.join(out, f'shot_{name}_{tick}.png')
            if not os.path.exists(bp):
                missing.append(f'shot_{name}_{tick}.png')
                b = Image.new('RGB', a.size)
            else:
                b = Image.open(bp).convert('RGB').resize(a.size)
            w, h = a.size
            s = Image.new('RGB', (w * 2, h))
            s.paste(a, (0, 0))
            s.paste(b, (w, 0))
            s = s.resize((w, h // 2))
            ImageDraw.Draw(s).text((6, 6), f'{name} tick {tick}   CS2 | viewer', fill=(255, 40, 40))
            s.save(os.path.join(out, f'{name}_{tick}.png'))
            rows.append(s)
        if rows:
            sheet = Image.new('RGB', (rows[0].width, rows[0].height * len(rows)))
            for i, row in enumerate(rows):
                sheet.paste(row, (0, i * row.height))
            sheet.save(os.path.join(out, f'sheet_{name}.png'))
    print('wrote', out)
    if missing:
        raise SystemExit(f'missing viewer screenshots: {", ".join(missing)} (see {os.path.join(out, "viewer.log")})')


if __name__ == '__main__':
    main()
