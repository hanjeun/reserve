"""화면 추적과 작은 글자 투영의 회귀를 확인해요."""
import importlib.util
import unittest
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

spec = importlib.util.spec_from_file_location('compose_hero', Path(__file__).with_name('compose-hero.py'))
hero = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hero)


class ScreenStabilityTests(unittest.TestCase):
    def trajectory(self):
        return np.array([[[100 + i * 2, 30 + i], [200 + i * 2, 40 + i],
                          [180 + i * 2, 340 + i], [80 + i * 2, 330 + i]] for i in range(60)], dtype=float)

    def test_constant_camera_motion_does_not_lag(self):
        truth = self.trajectory()
        np.testing.assert_allclose(hero.stabilize_quads(truth), truth, atol=1e-4)

    def test_single_corner_error_does_not_move_the_ui(self):
        truth = self.trajectory()
        observed = truth.copy()
        observed[30, 1] += [20, -18]
        error = np.linalg.norm(hero.stabilize_quads(observed) - truth, axis=2)
        self.assertLess(float(error.max()), 1)
        self.assertLess(float(error.mean()), .05)

    def test_noisy_perspective_stays_convex(self):
        truth = self.trajectory()
        truth[:, 1, 0] += np.linspace(0, 30, len(truth))
        observed = truth + np.random.default_rng(19).normal(0, .8, truth.shape)
        observed[25, 2] += [12, -8]
        for quad in hero.stabilize_quads(observed):
            self.assertTrue(cv2.isContourConvex(quad))
            self.assertGreater(cv2.contourArea(quad), 1)

    def test_small_strokes_do_not_strobe_with_subpixel_motion(self):
        pattern = ((np.indices((256, 256)).sum(axis=0) % 2) * 255).astype(np.uint8)
        image = np.dstack((pattern, pattern, pattern, np.full_like(pattern, 255)))
        raw, filtered = [], []
        for shift in np.linspace(0, .5, 9):
            quad = np.float32([[16 + shift, 16], [80 + shift, 16], [80 + shift, 80], [16 + shift, 80]])
            raw.append(hero.warp(image, quad, (96, 96))[24:72, 24:72, :3].mean())
            filtered.append(hero.warp(image, quad, (96, 96), prefilter=True)[24:72, 24:72, :3].mean())
        self.assertGreater(float(np.std(raw)), 30)
        self.assertLess(float(np.std(filtered)), 1)
        np.testing.assert_allclose(filtered, 127.5, atol=1)

    def test_transparent_edges_keep_their_color(self):
        image = np.full((64, 64, 4), [80, 120, 200, 128], dtype=np.uint8)
        quad = np.float32([[16, 16], [32, 16], [32, 32], [16, 32]])
        result = hero.warp(image, quad, (48, 48), prefilter=True)
        np.testing.assert_allclose(result[24, 24], [80, 120, 200, 128], atol=.05)

    def test_unfiltered_projection_keeps_its_existing_sampling(self):
        image = np.arange(64 * 64 * 4, dtype=np.uint8).reshape(64, 64, 4)
        quad = np.float32([[12, 10], [48, 12], [46, 50], [10, 48]])
        matrix = cv2.getPerspectiveTransform(np.float32([[0, 0], [64, 0], [64, 64], [0, 64]]), quad)
        expected = cv2.warpPerspective(image, matrix, (64, 64), flags=cv2.INTER_LINEAR)
        np.testing.assert_array_equal(hero.warp(image, quad, (64, 64)), expected)

    def test_invalid_observations_do_not_reach_the_encoder(self):
        with self.assertRaises(ValueError):
            hero.stabilize_quads(np.full((5, 4, 2), np.nan))


class PhoneCompositingTests(unittest.TestCase):
    def setUp(self):
        self.frame = np.full((500, 340, 3), 220, np.uint8)
        self.phone = np.full((200, 100, 4), [15, 15, 15, 255], np.uint8)
        self.phone[8:-8, 8:-8] = [250, 250, 250, 255]
        self.phone[30:38, 15:70] = [49, 130, 246, 255]
        self.quad = np.float32([[80, 30], [240, 35], [225, 440], [65, 435]])

    def render(self, frame):
        return hero.phone_composite(frame, self.phone, self.quad, 1)

    def test_original_camera_motion_does_not_reappear_on_the_ui(self):
        expected = self.render(self.frame)
        for x in [120, 125, 130]:
            frame = self.frame.copy()
            cv2.circle(frame, (x, 120), 4, (0, 0, 0), -1)
            np.testing.assert_array_equal(self.render(frame), expected)

    def test_isolated_warm_pixels_do_not_cut_holes_in_the_ui(self):
        frame = self.frame.copy()
        cv2.circle(frame, (140, 230), 10, (105, 145, 180), -1)
        np.testing.assert_array_equal(self.render(frame), self.render(self.frame))

    def test_connected_finger_stays_in_front_of_the_phone(self):
        frame = self.frame.copy()
        frame[250:290, 160:] = [105, 145, 180]
        result = self.render(frame)
        np.testing.assert_array_equal(result[260:280, 180:210], [180, 145, 105] * np.ones((20, 30, 1)))

    def test_original_bezel_is_not_left_beside_the_new_frame(self):
        frame = self.frame.copy()
        center = self.quad.mean(axis=0)
        body = np.zeros(frame.shape[:2], np.uint8)
        cv2.fillConvexPoly(body, np.int32(center + (self.quad - center) * 1.1), 255)
        frame[body > 0] = 30
        cv2.fillConvexPoly(frame, np.int32(self.quad), (220, 220, 220))
        painted = hero.warp(self.phone, hero.device_quad(self.quad), (340, 500), prefilter=True, samples=2)
        outside = (body > 0) & (painted[:, :, 3] < .01)
        self.assertGreater(int(outside.sum()), 100)
        self.assertGreater(float(self.render(frame)[outside].min()), 200)

    def test_hidden_composition_leaves_the_original_frame_unchanged(self):
        result = hero.phone_composite(self.frame, self.phone, self.quad, 0)
        np.testing.assert_array_equal(result, cv2.cvtColor(self.frame, cv2.COLOR_BGR2RGB))


class IdleAndFrameTests(unittest.TestCase):
    def test_idle_loop_changes_the_window_without_moving_the_subject(self):
        frames = [np.full((160, 980, 3), level, np.uint8) for level in range(24)]
        windows = []
        for frame in hero.idle_loop(frames):
            np.testing.assert_array_equal(frame[:, 520:800], frames[0][:, 520:800])
            windows.append(int(frame[50, 60, 0]))
        self.assertGreater(len(set(windows)), 4)
        self.assertLessEqual(abs(windows[-1] - windows[0]), 1)

    def test_clean_iphone_frame_does_not_use_the_capture_chroma_border(self):
        path = Path(__file__).with_name('images') / 'device' / 'iphone16-pro.png'
        hardware = np.array(Image.open(path).convert('RGBA'))
        capture = np.full((920, 450, 4), [0, 255, 0, 255], np.uint8)
        capture[23:897, 24:426] = [240, 240, 240, 255]
        capture[896, 24:426] = [209, 226, 210, 255]
        plate = hero.phone_plate(capture, hardware)
        np.testing.assert_array_equal(plate[300, 225], [240, 240, 240, 255])
        self.assertEqual(int(plate[0, 0, 3]), 0)
        r, g, b, alpha = plate.astype(int).transpose(2, 0, 1)
        self.assertFalse(np.any((g - np.maximum(r, b) > 15) & (alpha > 5)))

    def test_mobile_crop_follows_fractional_motion_without_a_pixel_jump(self):
        frame = np.zeros((720, 1088, 3), np.uint8)
        frame[:, 640:] = 255
        quad = np.float32([[560, 100], [720, 100], [720, 600], [560, 600]])
        first, first_quad = hero.profile_frame(frame, quad, 7, True)
        second, second_quad = hero.profile_frame(frame, quad + [.25, 0], 7, True)
        self.assertTrue(np.any(first != second))
        np.testing.assert_allclose(first_quad, second_quad, atol=1e-4)


if __name__ == '__main__':
    unittest.main()
