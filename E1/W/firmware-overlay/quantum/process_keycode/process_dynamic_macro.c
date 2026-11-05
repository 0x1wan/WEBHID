/* Copyright 2016 Jack Humbert
 * Copyright 2019 Drashna Jael're (@drashna, aka Christopher Courtney)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

/* Author: Wojciech Siewierski < wojciech dot siewierski at onet dot pl > */
#include "process_dynamic_macro.h"
#include <stddef.h>
#include <string.h>
#include "action_layer.h"
#include "keycodes.h"
#include "debug.h"
#include "wait.h"
#include "eeprom.h"

#ifdef BACKLIGHT_ENABLE
#    include "backlight.h"
#endif

// ============================================================
// 기존 DM 코드 (변경 없음)
// ============================================================

void dynamic_macro_led_blink(void) {
#ifdef BACKLIGHT_ENABLE
    backlight_toggle();
    wait_ms(100);
    backlight_toggle();
#endif
}

__attribute__((weak)) bool dynamic_macro_record_start_kb(int8_t direction) {
    return dynamic_macro_record_start_user(direction);
}
__attribute__((weak)) bool dynamic_macro_record_start_user(int8_t direction) {
    dynamic_macro_led_blink();
    return true;
}
__attribute__((weak)) bool dynamic_macro_play_kb(int8_t direction) {
    return dynamic_macro_play_user(direction);
}
__attribute__((weak)) bool dynamic_macro_play_user(int8_t direction) {
    dynamic_macro_led_blink();
    return true;
}
__attribute__((weak)) bool dynamic_macro_record_key_kb(int8_t direction, keyrecord_t *record) {
    return dynamic_macro_record_key_user(direction, record);
}
__attribute__((weak)) bool dynamic_macro_record_key_user(int8_t direction, keyrecord_t *record) {
    dynamic_macro_led_blink();
    return true;
}
__attribute__((weak)) bool dynamic_macro_record_end_kb(int8_t direction) {
    return dynamic_macro_record_end_user(direction);
}
__attribute__((weak)) bool dynamic_macro_record_end_user(int8_t direction) {
    dynamic_macro_led_blink();
    return true;
}
__attribute__((weak)) bool dynamic_macro_valid_key_kb(uint16_t keycode, keyrecord_t *record) {
    return dynamic_macro_valid_key_user(keycode, record);
}
__attribute__((weak)) bool dynamic_macro_valid_key_user(uint16_t keycode, keyrecord_t *record) {
    return true;
}

#define DYNAMIC_MACRO_CURRENT_SLOT()           (direction > 0 ? 1 : 2)
#define DYNAMIC_MACRO_CURRENT_LENGTH(B, P)     ((int)(direction * ((P) - (B))))
#define DYNAMIC_MACRO_CURRENT_CAPACITY(B, E2)  ((int)(direction * ((E2) - (B)) + 1))

void dynamic_macro_record_start(keyrecord_t **macro_pointer, keyrecord_t *macro_buffer, int8_t direction) {
    dprintln("dynamic macro recording: started");
    dynamic_macro_record_start_kb(direction);
    clear_keyboard();
    layer_clear();
    *macro_pointer = macro_buffer;
}

void dynamic_macro_play(keyrecord_t *macro_buffer, keyrecord_t *macro_end, int8_t direction) {
    dprintf("dynamic macro: slot %d playback\n", DYNAMIC_MACRO_CURRENT_SLOT());
    layer_state_t saved_layer_state = layer_state;
    clear_keyboard();
    layer_clear();
    while (macro_buffer != macro_end) {
        process_record(macro_buffer);
        macro_buffer += direction;
#ifdef DYNAMIC_MACRO_DELAY
        wait_ms(DYNAMIC_MACRO_DELAY);
#endif
    }
    clear_keyboard();
    layer_state_set(saved_layer_state);
    dynamic_macro_play_kb(direction);
}

void dynamic_macro_record_key(keyrecord_t *macro_buffer, keyrecord_t **macro_pointer, keyrecord_t *macro2_end, int8_t direction, keyrecord_t *record) {
    if (!record->event.pressed && *macro_pointer == macro_buffer) {
        dprintln("dynamic macro: ignoring a leading key-up event");
        return;
    }
    if (*macro_pointer - direction != macro2_end) {
        **macro_pointer = *record;
        *macro_pointer += direction;
    }
    dynamic_macro_record_key_kb(direction, record);
    dprintf("dynamic macro: slot %d length: %d/%d\n", DYNAMIC_MACRO_CURRENT_SLOT(), DYNAMIC_MACRO_CURRENT_LENGTH(macro_buffer, *macro_pointer), DYNAMIC_MACRO_CURRENT_CAPACITY(macro_buffer, macro2_end));
}

void dynamic_macro_record_end(keyrecord_t *macro_buffer, keyrecord_t *macro_pointer, int8_t direction, keyrecord_t **macro_end) {
    dynamic_macro_record_end_kb(direction);
    while (macro_pointer != macro_buffer && (macro_pointer - direction)->event.pressed) {
        dprintln("dynamic macro: trimming a trailing key-down event");
        macro_pointer -= direction;
    }
    dprintf("dynamic macro: slot %d saved, length: %d\n", DYNAMIC_MACRO_CURRENT_SLOT(), DYNAMIC_MACRO_CURRENT_LENGTH(macro_buffer, macro_pointer));
    *macro_end = macro_pointer;
}

static keyrecord_t macro_buffer[DYNAMIC_MACRO_SIZE];
static keyrecord_t *macro_end                        = macro_buffer;
static keyrecord_t *const r_macro_buffer             = macro_buffer + DYNAMIC_MACRO_SIZE - 1;
static keyrecord_t *r_macro_end                      = macro_buffer + DYNAMIC_MACRO_SIZE - 1;
static keyrecord_t *macro_pointer                    = NULL;
static uint8_t      macro_id                         = 0;

void dynamic_macro_stop_recording(void) {
    switch (macro_id) {
        case 1:
            dynamic_macro_record_end(macro_buffer, macro_pointer, +1, &macro_end);
            break;
        case 2:
            dynamic_macro_record_end(r_macro_buffer, macro_pointer, -1, &r_macro_end);
            break;
    }
    macro_id = 0;
}

bool process_dynamic_macro(uint16_t keycode, keyrecord_t *record) {
    if (macro_id == 0) {
        if (!record->event.pressed) {
            switch (keycode) {
                case QK_DYNAMIC_MACRO_RECORD_START_1:
                    dynamic_macro_record_start(&macro_pointer, macro_buffer, +1);
                    macro_id = 1;
                    return false;
                case QK_DYNAMIC_MACRO_RECORD_START_2:
                    dynamic_macro_record_start(&macro_pointer, r_macro_buffer, -1);
                    macro_id = 2;
                    return false;
                case QK_DYNAMIC_MACRO_PLAY_1:
                    dynamic_macro_play(macro_buffer, macro_end, +1);
                    return false;
                case QK_DYNAMIC_MACRO_PLAY_2:
                    dynamic_macro_play(r_macro_buffer, r_macro_end, -1);
                    return false;
            }
        }
    } else {
        switch (keycode) {
            case QK_DYNAMIC_MACRO_RECORD_START_1:
            case QK_DYNAMIC_MACRO_RECORD_START_2:
            case QK_DYNAMIC_MACRO_RECORD_STOP:
                if (record->event.pressed ^ (keycode != QK_DYNAMIC_MACRO_RECORD_STOP)) {
                    dynamic_macro_stop_recording();
                }
                return false;
#ifdef DYNAMIC_MACRO_NO_NESTING
            case QK_DYNAMIC_MACRO_PLAY_1:
            case QK_DYNAMIC_MACRO_PLAY_2:
                dprintln("dynamic macro: ignoring macro play key while recording");
                return false;
#endif
            default:
                if (dynamic_macro_valid_key_kb(keycode, record)) {
                    switch (macro_id) {
                        case 1:
                            dynamic_macro_record_key(macro_buffer, &macro_pointer, r_macro_end, +1, record);
                            break;
                        case 2:
                            dynamic_macro_record_key(r_macro_buffer, &macro_pointer, macro_end, -1, record);
                            break;
                    }
                }
                return true;
        }
    }
    return true;
}

// ============================================================
// 기존 DM EEPROM (변경 없음)
// ============================================================

#define DM_EEPROM_BASE  37
#define DM_EEPROM_LEN1  (DM_EEPROM_BASE)
#define DM_EEPROM_LEN2  (DM_EEPROM_BASE + 1)
#define DM_EEPROM_BUF1  (DM_EEPROM_BASE + 2)
#define DM_EEPROM_BUF2  (DM_EEPROM_BASE + 2 + 512)

typedef struct {
    uint8_t row;
    uint8_t col;
    uint8_t pressed;
    uint8_t time_lo;
} dm_record_t;

void dynamic_macro_save_eeprom(void) {
    uint8_t len1 = (uint8_t)(macro_end - macro_buffer);
    uint8_t len2 = (uint8_t)(r_macro_buffer - r_macro_end);

    eeprom_write_byte((uint8_t *)DM_EEPROM_LEN1, len1);
    eeprom_write_byte((uint8_t *)DM_EEPROM_LEN2, len2);

    for (uint8_t i = 0; i < len1; i++) {
        dm_record_t rec = {
            .row     = macro_buffer[i].event.key.row,
            .col     = macro_buffer[i].event.key.col,
            .pressed = macro_buffer[i].event.pressed ? 1 : 0,
            .time_lo = (uint8_t)(macro_buffer[i].event.time & 0xFF),
        };
        eeprom_write_block(&rec,
            (uint8_t *)(DM_EEPROM_BUF1 + i * sizeof(dm_record_t)),
            sizeof(dm_record_t));
    }

    for (uint8_t i = 0; i < len2; i++) {
        dm_record_t rec = {
            .row     = r_macro_buffer[-i].event.key.row,
            .col     = r_macro_buffer[-i].event.key.col,
            .pressed = r_macro_buffer[-i].event.pressed ? 1 : 0,
            .time_lo = (uint8_t)(r_macro_buffer[-i].event.time & 0xFF),
        };
        eeprom_write_block(&rec,
            (uint8_t *)(DM_EEPROM_BUF2 + i * sizeof(dm_record_t)),
            sizeof(dm_record_t));
    }
}

void dynamic_macro_load_eeprom(void) {
    uint8_t len1 = eeprom_read_byte((uint8_t *)DM_EEPROM_LEN1);
    uint8_t len2 = eeprom_read_byte((uint8_t *)DM_EEPROM_LEN2);

    if (len1 > DYNAMIC_MACRO_SIZE || len2 > DYNAMIC_MACRO_SIZE) return;

    for (uint8_t i = 0; i < len1; i++) {
        dm_record_t rec;
        eeprom_read_block(&rec,
            (const uint8_t *)(DM_EEPROM_BUF1 + i * sizeof(dm_record_t)),
            sizeof(dm_record_t));
        macro_buffer[i].event.key.row = rec.row;
        macro_buffer[i].event.key.col = rec.col;
        macro_buffer[i].event.pressed = rec.pressed;
        macro_buffer[i].event.time    = rec.time_lo;
    }
    macro_end = macro_buffer + len1;

    for (uint8_t i = 0; i < len2; i++) {
        dm_record_t rec;
        eeprom_read_block(&rec,
            (const uint8_t *)(DM_EEPROM_BUF2 + i * sizeof(dm_record_t)),
            sizeof(dm_record_t));
        r_macro_buffer[-i].event.key.row = rec.row;
        r_macro_buffer[-i].event.key.col = rec.col;
        r_macro_buffer[-i].event.pressed = rec.pressed;
        r_macro_buffer[-i].event.time    = rec.time_lo;
    }
    r_macro_end = r_macro_buffer - len2;
}

uint8_t dynamic_macro_get_length_1(void) {
    return (uint8_t)(macro_end - macro_buffer);
}

uint8_t dynamic_macro_get_length_2(void) {
    return (uint8_t)(r_macro_buffer - r_macro_end);
}

void dynamic_macro_get_buffer_1(uint8_t page, uint8_t *buf) {
    uint8_t start = page * 10;
    uint8_t len   = dynamic_macro_get_length_1();
    for (uint8_t i = 0; i < 10; i++) {
        uint8_t idx    = start + i;
        uint8_t offset = i * 3;
        if (idx >= len) {
            buf[offset]     = 0xFF;
            buf[offset + 1] = 0x00;
            buf[offset + 2] = 0x00;
        } else {
            buf[offset]     = (macro_buffer[idx].event.key.row << 4)
                            | (macro_buffer[idx].event.key.col & 0x0F);
            buf[offset + 1] = macro_buffer[idx].event.pressed ? 1 : 0;
            buf[offset + 2] = (uint8_t)(macro_buffer[idx].event.time & 0xFF);
        }
    }
}

// ============================================================
// 신규: Auto Log (자동 키로깅)
// ============================================================

// EEPROM 주소
#define AUTO_LOG_EEPROM_COUNT   1063
#define AUTO_LOG_EEPROM_START   1064
#define AUTO_LOG_MAX_RECORDS    128
#define AUTO_LOG_RECORD_SIZE    5

// EEPROM 주소
#define WPM_LOG_EEPROM_COUNT    1704
#define WPM_LOG_EEPROM_START    1705
#define WPM_LOG_MAX_SLOTS       120
#define WPM_LOG_SLOT_SIZE       2

// 자료구조
typedef struct {
    uint8_t row;
    uint8_t col;
    uint8_t pressed;
    uint8_t time_lo;   // event.time & 0xFF
    uint8_t time_hi;   // (event.time >> 8) & 0xFF
} auto_log_record_t;   // 5바이트

typedef struct {
    uint8_t timestamp; // 부팅 후 분 단위
    uint8_t wpm;
} wpm_log_slot_t;      // 2바이트

// RAM 버퍼
static auto_log_record_t auto_log_buf[AUTO_LOG_MAX_RECORDS];
static uint8_t           auto_log_count = 0;
static uint8_t           auto_log_head  = 0;  // ring: 다음 쓸 위치

static wpm_log_slot_t    wpm_log_buf[WPM_LOG_MAX_SLOTS];
static uint8_t           wpm_log_count  = 0;

// ── Auto Log 함수 ─────────────────────────────────────────────

void auto_log_push(uint8_t row, uint8_t col, uint8_t pressed, uint16_t timestamp) {
    auto_log_record_t rec = {
        .row     = row,
        .col     = col,
        .pressed = pressed,
        .time_lo = (uint8_t)(timestamp & 0xFF),
        .time_hi = (uint8_t)((timestamp >> 8) & 0xFF),
    };
    auto_log_buf[auto_log_head] = rec;
    auto_log_head = (auto_log_head + 1) % AUTO_LOG_MAX_RECORDS;
    if (auto_log_count < AUTO_LOG_MAX_RECORDS) {
        auto_log_count++;
    }
    // count == 128이면 head만 전진 → 오래된 것 자동 덮어쓰기
}

uint8_t auto_log_get_count(void) {
    return auto_log_count;
}

// page당 5레코드, buf에 (row, col, pressed, time_lo, time_hi) 순서로 채움
// buf 크기: 5 * 5 = 25바이트 이상 보장 필요 (호출측 책임)
// 반환값: 실제로 채운 레코드 수
uint8_t auto_log_get_page(uint8_t page, uint8_t *buf) {
    uint8_t records_per_page = 5;
    uint8_t start_idx        = page * records_per_page;

    if (start_idx >= auto_log_count) return 0;

    uint8_t available = auto_log_count - start_idx;
    uint8_t to_send   = (available < records_per_page) ? available : records_per_page;

    // oldest 레코드 위치 계산 (ring buffer 정순 재정렬)
    uint8_t oldest = (auto_log_head + AUTO_LOG_MAX_RECORDS - auto_log_count)
                     % AUTO_LOG_MAX_RECORDS;

    for (uint8_t i = 0; i < to_send; i++) {
        uint8_t buf_idx           = (oldest + start_idx + i) % AUTO_LOG_MAX_RECORDS;
        auto_log_record_t *rec    = &auto_log_buf[buf_idx];
        uint8_t offset            = i * AUTO_LOG_RECORD_SIZE;
        buf[offset + 0]           = rec->row;
        buf[offset + 1]           = rec->col;
        buf[offset + 2]           = rec->pressed;
        buf[offset + 3]           = rec->time_lo;
        buf[offset + 4]           = rec->time_hi;
    }
    return to_send;
}

bool auto_log_save_eeprom(void) {
    eeprom_update_byte((uint8_t *)AUTO_LOG_EEPROM_COUNT, auto_log_count);

    // ring buffer를 oldest→newest 순서로 EEPROM에 선형 저장
    uint8_t oldest = (auto_log_head + AUTO_LOG_MAX_RECORDS - auto_log_count)
                     % AUTO_LOG_MAX_RECORDS;

    for (uint8_t i = 0; i < auto_log_count; i++) {
        uint8_t buf_idx = (oldest + i) % AUTO_LOG_MAX_RECORDS;
        eeprom_write_block(
            &auto_log_buf[buf_idx],
            (uint8_t *)(AUTO_LOG_EEPROM_START + i * AUTO_LOG_RECORD_SIZE),
            AUTO_LOG_RECORD_SIZE
        );
    }

    // 검증
    return (eeprom_read_byte((uint8_t *)AUTO_LOG_EEPROM_COUNT) == auto_log_count);
}

bool auto_log_load_eeprom(void) {
    uint8_t saved_count = eeprom_read_byte((uint8_t *)AUTO_LOG_EEPROM_COUNT);
    if (saved_count > AUTO_LOG_MAX_RECORDS) return false;

    auto_log_count = saved_count;
    auto_log_head  = saved_count % AUTO_LOG_MAX_RECORDS;

    // EEPROM에서 선형 순서로 로드 → buf[0]부터 채움
    eeprom_read_block(
        auto_log_buf,
        (const uint8_t *)AUTO_LOG_EEPROM_START,
        (uint16_t)auto_log_count * AUTO_LOG_RECORD_SIZE
    );

    return true;
}

void auto_log_clear(void) {
    memset(auto_log_buf, 0, sizeof(auto_log_buf));
    auto_log_count = 0;
    auto_log_head  = 0;
}

// ── WPM Log 함수 ──────────────────────────────────────────────

void wpm_log_push(uint8_t wpm, uint8_t timestamp_min) {
    if (wpm_log_count < WPM_LOG_MAX_SLOTS) {
        wpm_log_buf[wpm_log_count].timestamp = timestamp_min;
        wpm_log_buf[wpm_log_count].wpm       = wpm;
        wpm_log_count++;
    } else {
        // 가득 찬 경우: 한 칸씩 앞으로 밀고 맨 뒤에 삽입
        memmove(&wpm_log_buf[0], &wpm_log_buf[1],
                (WPM_LOG_MAX_SLOTS - 1) * WPM_LOG_SLOT_SIZE);
        wpm_log_buf[WPM_LOG_MAX_SLOTS - 1].timestamp = timestamp_min;
        wpm_log_buf[WPM_LOG_MAX_SLOTS - 1].wpm       = wpm;
        // count는 MAX로 고정
    }
}

uint8_t wpm_log_get_count(void) {
    return wpm_log_count;
}

// page당 10슬롯, buf에 (timestamp, wpm) 순서로 채움
// buf 크기: 10 * 2 = 20바이트 이상 보장 필요
// 반환값: 실제로 채운 슬롯 수
uint8_t wpm_log_get_page(uint8_t page, uint8_t *buf) {
    uint8_t slots_per_page = 10;
    uint8_t start_idx      = page * slots_per_page;

    if (start_idx >= wpm_log_count) return 0;

    uint8_t available = wpm_log_count - start_idx;
    uint8_t to_send   = (available < slots_per_page) ? available : slots_per_page;

    for (uint8_t i = 0; i < to_send; i++) {
        uint8_t offset      = i * WPM_LOG_SLOT_SIZE;
        buf[offset + 0]     = wpm_log_buf[start_idx + i].timestamp;
        buf[offset + 1]     = wpm_log_buf[start_idx + i].wpm;
    }
    return to_send;
}

bool wpm_log_save_eeprom(void) {
    eeprom_update_byte((uint8_t *)WPM_LOG_EEPROM_COUNT, wpm_log_count);

    eeprom_write_block(
        wpm_log_buf,
        (uint8_t *)WPM_LOG_EEPROM_START,
        (uint16_t)wpm_log_count * WPM_LOG_SLOT_SIZE
    );

    return (eeprom_read_byte((uint8_t *)WPM_LOG_EEPROM_COUNT) == wpm_log_count);
}

bool wpm_log_load_eeprom(void) {
    uint8_t saved_count = eeprom_read_byte((uint8_t *)WPM_LOG_EEPROM_COUNT);
    if (saved_count > WPM_LOG_MAX_SLOTS) return false;

    wpm_log_count = saved_count;

    eeprom_read_block(
        wpm_log_buf,
        (const uint8_t *)WPM_LOG_EEPROM_START,
        (uint16_t)wpm_log_count * WPM_LOG_SLOT_SIZE
    );

    return true;
}

void wpm_log_clear(void) {
    memset(wpm_log_buf, 0, sizeof(wpm_log_buf));
    wpm_log_count = 0;
}


