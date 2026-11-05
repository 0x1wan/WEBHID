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
#pragma once

#include <stdint.h>
#include <stdbool.h>
#include "action.h"

/* May be overridden with a custom value. Be aware that the effective
 * macro length is half of this value: each keypress is recorded twice
 * because of the down-event and up-event. This is not a bug, it's the
 * intended behavior.
 *
 * Usually it should be fine to set the macro size to at least 256 but
 * there have been reports of it being too much in some users' cases,
 * so 128 is considered a safe default.
 */
#ifndef DYNAMIC_MACRO_SIZE
#    define DYNAMIC_MACRO_SIZE 128
#endif

void dynamic_macro_led_blink(void);
bool process_dynamic_macro(uint16_t keycode, keyrecord_t *record);
bool dynamic_macro_record_start_kb(int8_t direction);
bool dynamic_macro_record_start_user(int8_t direction);
bool dynamic_macro_play_kb(int8_t direction);
bool dynamic_macro_play_user(int8_t direction);
bool dynamic_macro_record_key_kb(int8_t direction, keyrecord_t *record);
bool dynamic_macro_record_key_user(int8_t direction, keyrecord_t *record);
bool dynamic_macro_record_end_kb(int8_t direction);
bool dynamic_macro_record_end_user(int8_t direction);
bool dynamic_macro_valid_key_kb(uint16_t keycode, keyrecord_t *record);
bool dynamic_macro_valid_key_user(uint16_t keycode, keyrecord_t *record);
void dynamic_macro_stop_recording(void);

void    dynamic_macro_save_eeprom(void);
void    dynamic_macro_load_eeprom(void);
uint8_t dynamic_macro_get_length_1(void);
uint8_t dynamic_macro_get_length_2(void);
void    dynamic_macro_get_buffer_1(uint8_t page, uint8_t *buf);


// process_dynamic_macro.h 에 아래 선언 추가 필요
// (기존 헤더 파일 하단에 append)

// ── 신규: Auto Log ─────────────────────────────────────────
void    auto_log_push(uint8_t row, uint8_t col, uint8_t pressed, uint16_t timestamp);
uint8_t auto_log_get_count(void);
uint8_t auto_log_get_page(uint8_t page, uint8_t *buf);
bool    auto_log_save_eeprom(void);
bool    auto_log_load_eeprom(void);
void    auto_log_clear(void);

// ── 신규: WPM Log ──────────────────────────────────────────
void    wpm_log_push(uint8_t wpm, uint8_t timestamp_min);
uint8_t wpm_log_get_count(void);
uint8_t wpm_log_get_page(uint8_t page, uint8_t *buf);
bool    wpm_log_save_eeprom(void);
bool    wpm_log_load_eeprom(void);
void    wpm_log_clear(void);
