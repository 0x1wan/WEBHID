// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include QMK_KEYBOARD_H
#include "raw_hid.h"
#include "timer.h"
#include <string.h>
#include "descriptor_adapter.h"
#ifdef E2_SWAP_INTERFACES
_Static_assert(RAW_INTERFACE == 2 && SHARED_INTERFACE == 1, "S18 interface swap was not applied");
#endif
static bool e2_boot_pending;
static uint32_t e2_boot_at;
const char e2_firmware_id[] __attribute__((used)) = "E2_" E2_CASE_ID ":v2";

void raw_hid_receive(uint8_t src, uint8_t *data, uint8_t length) {
    if (src != RAW_HID_SRC_USB || length != 32 || data[0] != 1) return;
    data++; length--;
    if (memcmp(data, "E2HL", 4) || data[4] != 1) return;
    uint8_t reply[31]; memcpy(reply, data, 31); reply[5] |= 0x80; reply[6] = 0;
    switch (data[5]) {
        case 1: break;
        case 2:
            memset(reply + 12, 0, 19);
            memcpy(reply + 12, e2_firmware_id, sizeof(e2_firmware_id) - 1);
            break;
        case 3:
            if (memcmp(data + 12, "BOOT", 4)) reply[6] = 2;
            else { e2_boot_pending = true; e2_boot_at = timer_read32(); }
            break;
        case 4:
            e2_feature_wire[0] = 2; memcpy(e2_feature_wire + 1, reply, 31);
            break;
        case 5: {
            uint16_t value = ((uint16_t)data[12] << 8) | data[13];
            uint16_t iface = data[14] | ((uint16_t)data[15] << 8);
            uint16_t offset = data[16] | ((uint16_t)data[17] << 8);
            const void *address = NULL;
            uint16_t n = get_usb_descriptor(value, iface, 0xffff, &address);
            memset(reply + 12, 0, 19); reply[12] = n; reply[13] = n >> 8;
            if (address && offset < n) {
                uint16_t count = n - offset; if (count > 17) count = 17;
                memcpy(reply + 14, (const uint8_t *)address + offset, count);
            }
            break;
        }
        case 6:
            memset(reply + 12, 0, 19);
            reply[12] = E2_CASE_INDEX;
            reply[13] = 0;
#ifdef E2_ADD_COLLECTION
            reply[13] |= 1;
#endif
#ifdef E2_ADD_INTERFACE
            reply[13] |= 2;
#endif
#ifdef E2_ADD_FEATURE
            reply[13] |= 4;
#endif
            reply[14] = RAW_INTERFACE; reply[15] = SHARED_INTERFACE;
#ifdef E2_ADD_INTERFACE
            reply[16] = CONSOLE_INTERFACE;
#else
            reply[16] = 0xff;
#endif
            break;
        default: reply[6] = 1;
    }
    uint8_t wire_reply[32] = {1}; memcpy(wire_reply + 1, reply, 31);
    raw_hid_send(wire_reply, sizeof(wire_reply));
}
void housekeeping_task_user(void) {
    if (e2_boot_pending && timer_elapsed32(e2_boot_at) >= 500) { e2_boot_pending = false; reset_keyboard(); }
}
