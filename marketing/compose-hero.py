"""로컬 예시 UI와 지정한 원본으로 소개 영상을 합성해요."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

import cv2
import imageio_ffmpeg
import numpy as np
from PIL import Image

SOURCE_SHA = "8468d78800a3367505c370a3b8cbf0db8fc5c65a448ec6d3f2aaf0057159bdc0"
IDLE_SOURCE_FRAMES = 40
IDLE_BLEND_FRAMES = 8
IDLE_WINDOWS = (
    [(0, 0), (465, 0), (416, 175), (381, 350), (360, 453), (0, 481)],
    [(832, 0), (936, 0), (934, 280), (919, 349), (896, 383), (828, 405)],
)
ANCHORS = np.array([
    [4.25, 965, 367, 1005, 380, 903, 555, 858, 535],
    [4.5, 907, 351, 981, 369, 870, 581, 794, 556],
    [5, 771, 334, 872, 345, 789, 592, 682, 570],
    [5.5, 649, 275, 778, 288, 707, 577, 573, 552],
    [6, 581, 205, 744, 216, 673, 576, 504, 551],
    [6.5, 542, 118, 744, 135, 662, 597, 463, 563],
    [7, 530, 80, 757, 98, 671, 620, 440, 575],
    [7.5, 526, 78, 757, 96, 663, 623, 438, 577],
], dtype=np.float32)


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def ease(value):
    t = np.clip(value, 0, 1)
    return t * t * (3 - 2 * t)


def refine(frame, prior):
    """둥근 모서리와 손에 가린 점을 빼고 화면의 직선 경계를 맞춰요."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    lines = []
    for a, b in zip(prior, np.roll(prior, -1, axis=0)):
        along = b - a
        normal = np.array([along[1], -along[0]]) / np.linalg.norm(along)
        center = a + np.linspace(.18, .82, 55)[:, None] * along
        offsets = np.linspace(-12, 12, 49)
        samples = center[:, None, :] + offsets[None, :, None] * normal
        x, y = samples[:, :, 0].astype(np.float32), samples[:, :, 1].astype(np.float32)
        gradient = -(cv2.remap(gx, x, y, cv2.INTER_LINEAR) * normal[0]
                     + cv2.remap(gy, x, y, cv2.INTER_LINEAR) * normal[1])
        score = gradient / (1 + (offsets[None, :] / 6) ** 2)
        best = score.argmax(axis=1)
        points = samples[np.arange(len(center)), best]
        good = gradient[np.arange(len(center)), best] > 35
        if good.sum() < 10:
            points = center
        else:
            points = points[good]
        vx, vy, px, py = cv2.fitLine(points.astype(np.float32), cv2.DIST_HUBER, 0, .01, .01).reshape(-1)
        lines.append((np.array([px, py]), np.array([vx, vy])))
    corners = []
    for i in range(4):
        p, v = lines[i - 1]
        q, w = lines[i]
        try:
            point = p + np.linalg.solve(np.column_stack((v, -w)), q - p)[0] * v
            if np.linalg.norm(point - prior[i]) > 22:
                point = prior[i]
        except np.linalg.LinAlgError:
            point = prior[i]
        corners.append(point)
    return np.float32(corners)


def stabilize_quads(observations):
    values = np.asarray(observations, dtype=np.float64)
    if values.ndim != 3 or values.shape[1:] != (4, 2) or not np.isfinite(values).all():
        raise ValueError('Invalid screen observations')
    if len(values) < 3:
        return values.copy()
    count = len(values)
    differences = np.diff(np.eye(count), n=2, axis=0)
    curvature = differences.T @ differences

    def smooth(observed, strength):
        weights = np.ones(count)
        for _ in range(8):
            fitted = np.linalg.solve(np.diag(weights) + strength * curvature, weights[:, None] * observed)
            errors = np.linalg.norm(fitted - observed, axis=1)
            scale = max(.35, float(np.median(errors)) * 1.4826)
            weights = np.minimum(1, 2 * scale / np.maximum(errors, 1e-8))
        return fitted

    # 이동과 원근 변화를 분리해 한 모서리의 오검출이 화면 전체를 흔들지 않게 해요.
    a, b, c, d = [values[:, index] for index in range(4)]
    center = smooth((a + b + c + d) / 4, 4)
    horizontal = smooth((-a + b + c - d) / 2, 16)
    vertical = smooth((-a - b + c + d) / 2, 16)
    perspective = smooth((a - b + c - d) / 2, 32)
    result = np.float32(np.stack([
        center - horizontal / 2 - vertical / 2 + perspective / 2,
        center + horizontal / 2 - vertical / 2 - perspective / 2,
        center + horizontal / 2 + vertical / 2 + perspective / 2,
        center - horizontal / 2 + vertical / 2 - perspective / 2,
    ], axis=1))
    if any(not cv2.isContourConvex(quad) or cv2.contourArea(quad) <= 1 for quad in result):
        raise ValueError('Stabilized screen geometry is invalid')
    return result


def warp(image, quad, shape, prefilter=False, samples=1):
    h, w = image.shape[:2]
    matrix = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), np.float32(quad))
    if not prefilter:
        return cv2.warpPerspective(image, matrix, shape, flags=cv2.INTER_LINEAR)
    top, right, bottom, left = np.linalg.norm(np.roll(quad, -1, axis=0) - quad, axis=1)
    sx, sy = max(1e-4, min(top, bottom) / w), max(1e-4, min(left, right) / h)
    sigma_x = .5 * np.sqrt(max(0, sx ** -2 - 1))
    sigma_y = .5 * np.sqrt(max(0, sy ** -2 - 1))
    # 픽셀 면적에 맞춰 먼저 축소 필터링하고 투명 경계의 색 번짐도 막아요.
    pixels = image.astype(np.float32)
    pixels[:, :, :3] *= pixels[:, :, 3:4] / 255
    if max(sigma_x, sigma_y) > 0:
        pixels = cv2.GaussianBlur(pixels, (0, 0), sigmaX=max(.01, sigma_x), sigmaY=max(.01, sigma_y))
    if samples == 1:
        rendered = cv2.warpPerspective(pixels, matrix, shape, flags=cv2.INTER_LINEAR)
    else:
        # 원근으로 가늘어진 기기 테두리를 픽셀 안에서 여러 번 샘플링해요.
        left, top = np.maximum(0, np.floor(quad.min(axis=0)).astype(int) - 2)
        right, bottom = np.minimum(shape, np.ceil(quad.max(axis=0)).astype(int) + 3)
        rendered = np.zeros((shape[1], shape[0], 4), np.float32)
        if right > left and bottom > top:
            shift = (samples - 1) / 2
            scale = np.array([[samples, 0, shift - samples * left], [0, samples, shift - samples * top], [0, 0, 1]])
            width, height = right - left, bottom - top
            fine = cv2.warpPerspective(pixels, scale @ matrix, (width * samples, height * samples), flags=cv2.INTER_LINEAR)
            rendered[top:bottom, left:right] = cv2.resize(fine, (width, height), interpolation=cv2.INTER_AREA)
    rendered[:, :, :3] /= np.maximum(rendered[:, :, 3:4] / 255, 1e-6)
    return rendered


def overlay(base, rgba, quad):
    rendered = warp(rgba, quad, (base.shape[1], base.shape[0]), prefilter=True, samples=2)
    alpha = rendered[:, :, 3:4] / 255
    return np.uint8(np.clip(base * (1 - alpha) + rendered[:, :, :3] * alpha, 0, 255))


def device_quad(quad):
    center = np.asarray(quad).mean(axis=0)
    return np.float32(center + (quad - center) * 1.05)


def phone_plate(capture, hardware):
    # 캡처의 바깥 크로마키 경계는 버리고 원본 프레임 아래에 화면 영역만 넣어요.
    pixels = hardware.astype(np.float32)
    pixels[:, :, :3] *= pixels[:, :, 3:4] / 255
    pixels = cv2.resize(pixels, (450, 920), interpolation=cv2.INTER_AREA)
    alpha = pixels[:, :, 3] / 255
    contours, _ = cv2.findContours(np.uint8(alpha > .5), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    outline = np.zeros(alpha.shape, np.uint8)
    cv2.drawContours(outline, [max(contours, key=cv2.contourArea)], -1, 255, -1)
    interior = cv2.erode(outline, np.ones((7, 7), np.uint8))
    canvas = np.zeros_like(alpha)
    canvas[23:897, 24:426] = interior[23:897, 24:426] / 255
    screen = capture[:, :, :3].copy()
    screen[23:897, 24:426] = cv2.copyMakeBorder(screen[24:896, 25:425], 1, 1, 1, 1, cv2.BORDER_REPLICATE)
    exposed = canvas * (1 - alpha)
    combined = alpha + exposed
    colors = pixels[:, :, :3] + screen * exposed[:, :, None]
    colors /= np.maximum(combined[:, :, None], 1e-6)
    return np.uint8(np.rint(np.dstack((colors, combined * 255)).clip(0, 255)))


def idle_loop(frames):
    base = frames[0]
    matte = np.zeros(base.shape[:2], np.uint8)
    for window in IDLE_WINDOWS:
        cv2.fillConvexPoly(matte, np.int32(window), 255)
    alpha = cv2.GaussianBlur(matte, (17, 17), 3).astype(np.float32)[:, :, None] / 255
    start_blend = len(frames) - IDLE_BLEND_FRAMES
    for index in range(IDLE_BLEND_FRAMES, len(frames)):
        background = frames[index]
        if index >= start_blend:
            back = index - start_blend
            mix = ease((back + 1) / IDLE_BLEND_FRAMES)
            background = cv2.addWeighted(background, 1 - mix, frames[back], mix, 0)
        yield np.uint8(np.rint(base * (1 - alpha) + background * alpha))


def hand_occlusion(original, footprint):
    r, g, b = [original[:, :, axis].astype(np.float32) for axis in range(3)]
    skin = np.uint8((r - g > 4) & (g - b > 3) & (r > 65))
    _, labels = cv2.connectedComponents(skin)
    outside = np.unique(labels[(footprint == 0) & (skin > 0)])
    # 기기 밖의 손과 이어진 영역만 남겨 화면 안의 색 변화가 구멍을 만들지 않게 해요.
    visible = np.isin(labels, outside) & (skin > 0)
    return cv2.GaussianBlur(visible.astype(np.float32), (5, 5), .7)


def phone_composite(frame, phone, quad, opacity):
    original = cv2.cvtColor(frame[:, :1088], cv2.COLOR_BGR2RGB)
    if opacity <= 0:
        return original
    footprint = np.zeros(original.shape[:2], np.uint8)
    cv2.fillConvexPoly(footprint, np.int32(device_quad(quad)), 255)
    hand = hand_occlusion(original, footprint)
    # 테두리와 UI에 같은 변환을 적용해 둘 사이의 상대 이동을 없애요.
    paint = warp(phone, device_quad(quad), (original.shape[1], original.shape[0]), prefilter=True, samples=2)
    source_screen = np.zeros_like(footprint)
    cv2.fillConvexPoly(source_screen, np.int32(quad), 255)
    luminance = original.mean(axis=2)
    neutral = (source_screen > 0) & (hand < .01) & (luminance > 100)
    neutral &= original.max(axis=2).astype(float) - original.min(axis=2) < 40
    tone = np.median(original[neutral], axis=0) if neutral.any() else np.full(3, 220)
    # 원본 카메라·베젤의 검은 픽셀은 조명 정보로 다시 투영하지 않아요.
    lighting = np.where(neutral[:, :, None], original, tone).astype(np.float32)
    lighting = cv2.GaussianBlur(lighting, (0, 0), 5)
    source_body = np.zeros_like(footprint)
    center = quad.mean(axis=0)
    cv2.fillConvexPoly(source_body, np.int32(center + (quad - center) * 1.12), 255)
    erase = np.uint8((source_body > 0) & (hand < .01)) * 255
    clean = cv2.inpaint(original, erase, 3, cv2.INPAINT_TELEA) if erase.any() else original
    clean = original * (1 - opacity) + clean * opacity
    alpha = paint[:, :, 3:4] / 255 * (1 - hand[:, :, None]) * opacity
    lit = paint[:, :, :3] * lighting / 255
    return np.uint8(np.clip(clean * (1 - alpha) + lit * alpha, 0, 255))


def profile_frame(frame, quad, time, mobile):
    if not mobile:
        return frame, quad
    following = ease((time - 3) / 1.8)
    center = np.clip(766 + (quad.mean(axis=0)[0] - 766) * following, 216, 872)
    scale = 720 / 432
    offset = np.array([(216 - center) * scale + (scale - 1) / 2, (scale - 1) / 2])
    # 잘라내는 위치를 정수로 반올림하지 않아 모바일 테두리가 한 픽셀씩 튀지 않아요.
    matrix = np.float32([[scale, 0, offset[0]], [0, scale, offset[1]]])
    cropped = cv2.warpAffine(frame, matrix, (720, 1200), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return cropped, quad * scale + offset


def encoder(path, width, height, fps):
    return subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), '-y', '-loglevel', 'error',
        '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', f'{width}x{height}', '-framerate', str(fps),
        '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        '-threads', '2', '-movflags', '+faststart', str(path)], stdin=subprocess.PIPE)


def compose(source, capture, output):
    if digest(source) != SOURCE_SHA:
        raise ValueError('Source video does not match the reviewed composition')
    output.mkdir(parents=True, exist_ok=True)
    phone = np.array(Image.open(capture).convert('RGBA'))
    if phone.shape != (920, 450, 4):
        raise ValueError('Phone capture must be exactly 450x920')
    if phone[:, :, 3].min() == 255:
        rgb = phone[:, :, :3].astype(np.float32)
        green = np.maximum(0, rgb[:, :, 1] - np.maximum(rgb[:, :, 0], rgb[:, :, 2]))
        alpha = np.where(green > 25, 1 - green / 255, 1)
        rgb[:, :, 1] -= (1 - alpha) * 255
        rgb /= np.maximum(alpha[:, :, None], .001)
        phone[:, :, :3] = np.uint8(np.clip(rgb, 0, 255))
        phone[:, :, 3] = np.uint8(alpha * 255)
    Image.fromarray(phone).save(output / 'phone-front.png')
    hardware_path = Path(__file__).with_name('images') / 'device' / 'iphone16-pro.png'
    hardware = Image.open(hardware_path).convert('RGBA')
    if hardware.size != (1350, 2760):
        raise ValueError('Unexpected iPhone frame dimensions')
    phone = phone_plate(phone, np.array(hardware))
    cap = cv2.VideoCapture(str(source))
    fps, count = cap.get(cv2.CAP_PROP_FPS), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if fps != 24 or count != 180:
        raise ValueError('Source timing differs from the reviewed video')
    quads, idle_source = [], []
    for index in range(count):
        ok, frame = cap.read()
        if not ok:
            raise ValueError('Source decode failed')
        if index < IDLE_SOURCE_FRAMES:
            idle_source.append(cv2.cvtColor(frame[:, :1088], cv2.COLOR_BGR2RGB))
        time = index / fps
        prior = np.array([np.interp(time, ANCHORS[:, 0], ANCHORS[:, i]) for i in range(1, 9)]).reshape(4, 2)
        quads.append(refine(frame, prior) if time >= 4.25 else prior)
    cap.release()
    quads = np.array(quads)
    first_screen = int(4.25 * fps)
    quads[first_screen:] = stabilize_quads(quads[first_screen:])
    profiles = {
        'desktop': {'width': 1088, 'height': 720, 'frame': [400, 40, 310, 310 * 920 / 450]},
        'mobile': {'width': 720, 'height': 1200, 'frame': [135, 150, 450, 920]},
    }
    idle_writers = {name: encoder(output / f'idle-{name}.mp4', p['width'], p['height'], fps) for name, p in profiles.items()}
    try:
        for picture in idle_loop(idle_source):
            for name, writer in idle_writers.items():
                image, _ = profile_frame(picture, quads[0], 0, name == 'mobile')
                writer.stdin.write(image.tobytes())
    finally:
        for writer in idle_writers.values():
            writer.stdin.close()
        if any([writer.wait() != 0 for writer in idle_writers.values()]):
            raise RuntimeError('Idle video encoding failed')
    idle_count = IDLE_SOURCE_FRAMES - IDLE_BLEND_FRAMES
    for name, profile in profiles.items():
        path = output / f'idle-{name}.mp4'
        decoded = cv2.VideoCapture(str(path))
        valid = decoded.get(cv2.CAP_PROP_FRAME_COUNT) == idle_count and decoded.get(cv2.CAP_PROP_FPS) == fps
        decoded.release()
        if not valid:
            raise ValueError('Idle loop timing does not match')
        profile.update(idle=path.name, idleSha256=digest(path))
    writers = {name: encoder(output / f'intro-{name}.mp4', p['width'], p['height'], fps) for name, p in profiles.items()}
    cap = cv2.VideoCapture(str(source))
    last = {}
    try:
        for index in range(count):
            ok, frame = cap.read()
            if not ok:
                raise ValueError('Source decode failed')
            time = index / fps
            picture = phone_composite(frame, phone, quads[index], ease((time - 4.25) / .2))
            for name, writer in writers.items():
                image, quad = profile_frame(picture, quads[index], time, name == 'mobile')
                if index == 0:
                    Image.fromarray(image).save(output / f'poster-{name}.webp', quality=90)
                writer.stdin.write(image.tobytes())
                if index == count - 1:
                    last[name] = (image, device_quad(quad))
        for name, writer in writers.items():
            image, quad = last[name]
            center = quad.mean(axis=0)
            outer = quad
            erase = np.zeros(image.shape[:2], np.uint8)
            cv2.fillConvexPoly(erase, np.int32(center + (quad - center) * 1.12), 255)
            clean = cv2.inpaint(image, erase, 12, cv2.INPAINT_TELEA)
            x, y, w, h = profiles[name]['frame']
            end = np.float32([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])
            for step in range(1, 25):
                t = step / 24
                replace = ease(t / .22)
                background = image * (1 - replace) + clean * replace
                fade = ease((t - .12) / .88)
                background = np.uint8(background * (1 - fade) + 255 * fade)
                moving = ease((t - .2) / .8)
                destination = outer * (1 - moving) + end * moving
                layer = phone.copy()
                layer[:, :, 3] = np.uint8(layer[:, :, 3] * replace)
                final = overlay(background, layer, destination)
                writer.stdin.write(final.tobytes())
            profiles[name]['expected'] = final
    finally:
        cap.release()
        for writer in writers.values():
            writer.stdin.close()
        if any(writer.wait() != 0 for writer in writers.values()):
            raise RuntimeError('Video encoding failed')
    for name, profile in profiles.items():
        path = output / f'intro-{name}.mp4'
        decoded = cv2.VideoCapture(str(path))
        if decoded.get(cv2.CAP_PROP_FRAME_COUNT) != 204:
            raise ValueError('Composed frame count does not match')
        decoded.set(cv2.CAP_PROP_POS_FRAMES, 203)
        ok, frame = decoded.read()
        decoded.release()
        if not ok:
            raise ValueError('Last composed frame cannot be decoded')
        quality = cv2.PSNR(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB), profile.pop('expected'))
        if quality < 34:
            raise ValueError('Final-frame fidelity is too low')
        profile.update(file=path.name, poster=f'poster-{name}.webp', sha256=digest(path), posterSha256=digest(output / f'poster-{name}.webp'))
        print(f'{name}: 204 frames, final-frame PSNR {quality:.2f} dB, {path.stat().st_size} bytes')
    metadata = {'version': 2, 'sourceSha256': SOURCE_SHA, 'phoneSha256': digest(output / 'phone-front.png'),
                'hardwareSha256': digest(hardware_path), 'idleFrames': idle_count,
                'fps': 24, 'duration': 8.5, 'scene': 'booking', 'progress': 0, 'viewport': [402, 780], 'profiles': profiles}
    (output / 'composition.json').write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--phone', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    compose(args.source.resolve(), args.phone.resolve(), args.output.resolve())
