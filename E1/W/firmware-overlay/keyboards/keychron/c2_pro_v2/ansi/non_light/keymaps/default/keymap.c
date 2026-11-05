/* Copyright 2025 @ Keychron (https://www.keychron.com)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */

#include QMK_KEYBOARD_H

enum layers{
  MAC_BASE,
  MAC_FN,
  WIN_BASE,
  WIN_FN,
};

#define KC_TASK LGUI(KC_TAB)
#define KC_FLXP LGUI(KC_E)

// clang-format off
const uint16_t PROGMEM keymaps[][MATRIX_ROWS][MATRIX_COLS] = {
    [MAC_BASE] = LAYOUT_104_ansi(
        KC_ESC,             KC_BRID,  KC_BRIU,  _______,  _______,  _______,  _______,  KC_MPRV,  KC_MPLY,  KC_MNXT,  KC_MUTE,  KC_VOLD,    KC_VOLU,  KC_NO,    KC_NO,    _______,
        KC_GRV,   KC_1,     KC_2,     KC_3,     KC_4,     KC_5,     KC_6,     KC_7,     KC_8,     KC_9,     KC_0,     KC_MINS,  KC_EQL,     KC_BSPC,  KC_INS,   KC_HOME,  KC_PGUP,  KC_NUM,   KC_PSLS,  KC_PAST,  KC_PMNS,
        KC_TAB,   KC_Q,     KC_W,     KC_E,     KC_R,     KC_T,     KC_Y,     KC_U,     KC_I,     KC_O,     KC_P,     KC_LBRC,  KC_RBRC,    KC_BSLS,  KC_DEL,   KC_END,   KC_PGDN,  KC_P7,    KC_P8,    KC_P9,    KC_PPLS,
        KC_CAPS,  KC_A,     KC_S,     KC_D,     KC_F,     KC_G,     KC_H,     KC_J,     KC_K,     KC_L,     KC_SCLN,  KC_QUOT,              KC_ENT,                                 KC_P4,    KC_P5,    KC_P6,
        KC_LSFT,            KC_Z,     KC_X,     KC_C,     KC_V,     KC_B,     KC_N,     KC_M,     KC_COMM,  KC_DOT,   KC_SLSH,              KC_RSFT,            KC_UP,              KC_P1,    KC_P2,    KC_P3,    KC_PENT,
        KC_LCTL,  KC_LOPT,  KC_LCMD,                                KC_SPC,                                 KC_RCMD,  KC_ROPT,  MO(MAC_FN), KC_RCTL,  KC_LEFT,  KC_DOWN,  KC_RGHT,  KC_P0,              KC_PDOT         ),

    [MAC_FN] = LAYOUT_104_ansi(
        _______,            KC_F1,    KC_F2,    KC_F3,    KC_F4,    KC_F5,    KC_F6,    KC_F7,    KC_F8,    KC_F9,    KC_F10,   KC_F11,     KC_F12,   _______,  _______,  _______,
        _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,    _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,
        _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,    _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,
        _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,              _______,                                _______,  _______,  _______,
        _______,            _______,  _______,  _______,  _______,  _______,  NK_TOGG,  _______,  _______,  _______,  _______,              _______,            _______,            _______,  _______,  _______,  _______,
        _______,  _______,  _______,                                _______,                                _______,  _______,  _______,    _______,  _______,  _______,  _______,  _______,            _______         ),

    [WIN_BASE] = LAYOUT_104_ansi(
        KC_ESC,             KC_F1,    KC_F2,    KC_F3,    KC_F4,    KC_F5,    KC_F6,    KC_F7,    KC_F8,    KC_F9,    KC_F10,   KC_F11,     KC_F12,   KC_PSCR,  KC_NO,    _______,
        KC_GRV,   KC_1,     KC_2,     KC_3,     KC_4,     KC_5,     KC_6,     KC_7,     KC_8,     KC_9,     KC_0,     KC_MINS,  KC_EQL,     KC_BSPC,  KC_INS,   KC_HOME,  KC_PGUP,  KC_NUM,   KC_PSLS,  KC_PAST,  KC_PMNS,
        KC_TAB,   KC_Q,     KC_W,     KC_E,     KC_R,     KC_T,     KC_Y,     KC_U,     KC_I,     KC_O,     KC_P,     KC_LBRC,  KC_RBRC,    KC_BSLS,  KC_DEL,   KC_END,   KC_PGDN,  KC_P7,    KC_P8,    KC_P9,    KC_PPLS,
        KC_CAPS,  KC_A,     KC_S,     KC_D,     KC_F,     KC_G,     KC_H,     KC_J,     KC_K,     KC_L,     KC_SCLN,  KC_QUOT,              KC_ENT,                                 KC_P4,    KC_P5,    KC_P6,
        KC_LSFT,            KC_Z,     KC_X,     KC_C,     KC_V,     KC_B,     KC_N,     KC_M,     KC_COMM,  KC_DOT,   KC_SLSH,              KC_RSFT,            KC_UP,              KC_P1,    KC_P2,    KC_P3,    KC_PENT,
        KC_LCTL,  KC_LWIN,  KC_LALT,                                KC_SPC,                                 KC_RALT,  KC_RWIN,  MO(WIN_FN), KC_RCTL,  KC_LEFT,  KC_DOWN,  KC_RGHT,  KC_P0,              KC_PDOT         ),

    [WIN_FN] = LAYOUT_104_ansi(
        _______,            KC_BRID,  KC_BRIU,  KC_TASK,  KC_FLXP,  _______,  _______,  KC_MPRV,  KC_MPLY,  KC_MNXT,  KC_MUTE,  KC_VOLD,    KC_VOLU,  _______,  _______,  _______,
        _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,    _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,
        _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,    _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,
        _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,  _______,              _______,                                _______,  _______,  _______,
        _______,            _______,  _______,  _______,  _______,  _______,  NK_TOGG,  _______,  _______,  _______,  _______,              _______,            _______,            _______,  _______,  _______,  _______,
        _______,  _______,  _______,                                _______,                                _______,  _______,  _______,    _______,  _______,  _______,  _______,  _______,            _______         ),
};
// clang-format on


#ifdef RAW_ENABLE
#include "raw_hid.h"
#include <string.h>
#include "wpm.h"
#include "process_dynamic_macro.h"
#include "eeprom.h"

// ── Raw HID 커맨드 정의 ────────────────────────────────────────

// 기존
#define CMD_WPM_GET_CURRENT     0x10
#define CMD_WPM_GET_BUFFER      0x11
#define CMD_DM_GET_LENGTH       0x20
#define CMD_DM_GET_BUFFER_1     0x22
#define CMD_DM_SAVE_EEPROM      0x23
#define CMD_DM_LOAD_EEPROM      0x24

// 신규: Auto Log
#define CMD_AUTO_LOG_GET_COUNT  0x30
#define CMD_AUTO_LOG_GET_BUFFER 0x31
#define CMD_AUTO_LOG_SAVE       0x32
#define CMD_AUTO_LOG_LOAD       0x33
#define CMD_AUTO_LOG_CLEAR      0x34

// 신규: WPM Log
#define CMD_WPM_LOG_GET_COUNT   0x40
#define CMD_WPM_LOG_GET_BUFFER  0x41
#define CMD_WPM_LOG_SAVE        0x42
#define CMD_WPM_LOG_LOAD        0x43
#define CMD_WPM_LOG_CLEAR       0x44

// 신규: Magic EEPROM
#define CMD_MAGIC_READ          0x50  // addr=3(DEFAULT_LAYER), addr=4(KEYMAP) 읽기
#define CMD_MAGIC_WRITE         0x51  // data[1]=addr, data[2]=value → EEPROM 쓰기
#define CMD_MAGIC_RESET         0x52  // addr=3,4 → 0x00으로 초기화 (복구)

// ── 부팅 초기화 ────────────────────────────────────────────────

void keyboard_post_init_user(void) {
    dynamic_macro_load_eeprom();
    auto_log_load_eeprom();
    wpm_log_load_eeprom();
}

// ── 자동 키로깅 ────────────────────────────────────────────────

static inline bool should_skip_auto_log(uint16_t keycode) {
    switch (keycode) {
        case QK_DYNAMIC_MACRO_RECORD_START_1:
        case QK_DYNAMIC_MACRO_RECORD_START_2:
        case QK_DYNAMIC_MACRO_PLAY_1:
        case QK_DYNAMIC_MACRO_PLAY_2:
        case QK_DYNAMIC_MACRO_RECORD_STOP:
            return true;
        default:
            return false;
    }
}

bool process_record_user(uint16_t keycode, keyrecord_t *record) {
    if (!should_skip_auto_log(keycode)) {
        auto_log_push(
            record->event.key.row,
            record->event.key.col,
            record->event.pressed ? 1 : 0,
            record->event.time
        );
    }
    return true;
}
#ifndef VIA_ENABLE
void post_process_record_user(uint16_t keycode, keyrecord_t *record) {
    static uint8_t previous[9] = {0};
    static bool have_previous = false;
    uint8_t buf[32] = {0};
    buf[0] = 0x01;
    buf[1] = keyboard_report->mods;
    memcpy(&buf[3], keyboard_report->keys, 6);
    if (have_previous && memcmp(previous, buf, sizeof(previous)) == 0) {
        return;
    }
    raw_hid_send(buf, sizeof(buf));
    memcpy(previous, buf, sizeof(previous));
    have_previous = true;
}

#endif // !VIA_ENABLE (post_process_record_user)

// ── WPM 주기 샘플링 ────────────────────────────────────────────

#define WPM_LOG_INTERVAL_MIN  1

void housekeeping_task_user(void) {
    static uint32_t last_sample_ms = 0;
    static uint8_t  boot_minutes   = 0;

    if (timer_elapsed32(last_sample_ms) >= (uint32_t)(WPM_LOG_INTERVAL_MIN * 60 * 1000UL)) {
        last_sample_ms = timer_read32();
        wpm_log_push(get_current_wpm(), boot_minutes);
        if (boot_minutes <= 255 - WPM_LOG_INTERVAL_MIN) {
            boot_minutes += WPM_LOG_INTERVAL_MIN;
        }
    }
}

#ifndef VIA_ENABLE
// ── Raw HID 수신 핸들러 ────────────────────────────────────────

void raw_hid_receive(uint8_t src, uint8_t *data, uint8_t length) {
    switch (data[0]) {

        // ── 기존: WPM ────────────────────────────────────────
        case CMD_WPM_GET_CURRENT:
            data[1] = get_current_wpm();
            break;

        case CMD_WPM_GET_BUFFER:
            get_wpm_buffer(&data[1], 25);
            break;

        // ── 기존: DM ─────────────────────────────────────────
        case CMD_DM_GET_LENGTH:
            data[1] = dynamic_macro_get_length_1();
            data[2] = dynamic_macro_get_length_2();
            break;

        case CMD_DM_GET_BUFFER_1:
            dynamic_macro_get_buffer_1(data[1], &data[2]);
            break;

        case CMD_DM_SAVE_EEPROM:
            dynamic_macro_save_eeprom();
            data[1] = 0x01;
            break;

        case CMD_DM_LOAD_EEPROM:
            dynamic_macro_load_eeprom();
            data[1] = 0x01;
            break;

        // ── 신규: Auto Log ────────────────────────────────────
        case CMD_AUTO_LOG_GET_COUNT:
            data[1] = auto_log_get_count();
            break;

        case CMD_AUTO_LOG_GET_BUFFER: {
            uint8_t page = data[1];
            uint8_t n    = auto_log_get_page(page, &data[3]);
            data[2]      = n;
            break;
        }

        case CMD_AUTO_LOG_SAVE:
            data[1] = auto_log_save_eeprom() ? 0x01 : 0x00;
            break;

        case CMD_AUTO_LOG_LOAD:
            data[1] = auto_log_load_eeprom() ? 0x01 : 0x00;
            break;

        case CMD_AUTO_LOG_CLEAR:
            auto_log_clear();
            data[1] = 0x01;
            break;

        // ── 신규: WPM Log ─────────────────────────────────────
        case CMD_WPM_LOG_GET_COUNT:
            data[1] = wpm_log_get_count();
            break;

        case CMD_WPM_LOG_GET_BUFFER: {
            uint8_t page = data[1];
            uint8_t n    = wpm_log_get_page(page, &data[3]);
            data[2]      = n;
            break;
        }

        case CMD_WPM_LOG_SAVE:
            data[1] = wpm_log_save_eeprom() ? 0x01 : 0x00;
            break;

        case CMD_WPM_LOG_LOAD:
            data[1] = wpm_log_load_eeprom() ? 0x01 : 0x00;
            break;

        case CMD_WPM_LOG_CLEAR:
            wpm_log_clear();
            data[1] = 0x01;
            break;

        // ── 신규: Magic EEPROM ────────────────────────────────

        case CMD_MAGIC_READ:
            // 공격 전 현재 상태 백업용
            // data[1] = DEFAULT_LAYER (addr=3)
            // data[2] = KEYMAP 비트필드 (addr=4)
            data[1] = eeprom_read_byte((uint8_t *)3);
            data[2] = eeprom_read_byte((uint8_t *)4);
            break;

        case CMD_MAGIC_WRITE:
            // data[1] = 대상 주소 (3 또는 4만 허용)
            // data[2] = 쓸 값
            // addr=0~2 는 MAGIC 넘버 영역 → 보호
            if (data[1] >= 3 && data[1] <= 4) {
                eeprom_update_byte((uint8_t *)(uintptr_t)data[1], data[2]);
                data[3] = 0x01; // 성공
            } else {
                data[3] = 0x00; // 거부 (보호 영역)
            }
            break;

        case CMD_MAGIC_RESET:
            // addr=3,4를 0x00으로 초기화 → 원상 복구
            eeprom_update_byte((uint8_t *)3, 0x00);
            eeprom_update_byte((uint8_t *)4, 0x00);
            data[1] = 0x01;
            break;
        
        case 0xEE:
        {
            uint8_t buf[32] = {0};
            buf[0] = 0x01;
            buf[1] = keyboard_report->mods;
            memcpy(&buf[3], keyboard_report->keys, 6);
            raw_hid_send(buf, 32);
            return;
        }
        default:
            data[1] = 0xFF;
            break;
    }

    raw_hid_send(data, length);
}

#endif // !VIA_ENABLE

// ── DM 후크 (기존 유지) ────────────────────────────────────────

bool dynamic_macro_record_end_user(int8_t direction) {
    dynamic_macro_save_eeprom();
    return true;
}

#endif // RAW_ENABLE