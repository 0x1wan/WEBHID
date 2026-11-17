// SPDX-License-Identifier: GPL-2.0-or-later
#include "quantum.h"
#include "usb_descriptor.h"
#include "transport.h"
#include "e2lab.h"
#include <string.h>
#ifndef E2_CASE_ID
#define E2_CASE_ID "S00"
#define E2_CASE_INDEX 0
#endif
#ifdef E2_ADD_FEATURE
#include "usb_report_handling.h"
static uint8_t _Alignas(4) feature_data[32];
bool __real_usb_get_report_cb(USBDriver *driver);
bool __wrap_usb_get_report_cb(USBDriver *driver) {
    uint8_t *s = driver->setup;
    if (s[0] == 0xa1 && s[1] == 1 && s[2] == 0 && s[3] == 3 && s[4] == RAW_INTERFACE && s[5] == 0) {
        usbSetupTransfer(driver, feature_data, sizeof(feature_data), NULL);
        return true;
    }
    return __real_usb_get_report_cb(driver);
}
#endif

// The vendor's wireless layer routes Raw HID through this function.
extern void replaced_hid_send(uint8_t *data, uint8_t length);
const char e2_firmware_id[] = "E2_M2_" E2_CASE_ID ":v1";
static bool boot_pending;
static uint32_t boot_at;

bool e2_command(uint8_t *data, uint8_t length) {
    // Leave all ordinary VIA packets to the vendor handler.
    if (length != 32 || memcmp(data, "E2HL", 4) || data[4] != 1) return false;
    // Never accept experiment control over Bluetooth or the wireless dongle.
    if (get_transport() != TRANSPORT_USB) return true;
    uint8_t reply[32];
    memcpy(reply, data, sizeof(reply));
    reply[5] |= 0x80;
    reply[6] = 0;
    switch (data[5]) {
        case 1: // PING: echo the challenge, including its nonce.
            break;
        case 2: // INFO
            memset(reply + 12, 0, 20);
            memcpy(reply + 12, e2_firmware_id, sizeof(e2_firmware_id) - 1);
            break;
        case 3: // BOOT: acknowledge before leaving USB runtime.
            if (memcmp(data + 12, "BOOT", 4)) reply[6] = 2;
            else if (!boot_pending) {
                boot_pending = true;
                boot_at = timer_read32();
            }
            break;
#ifdef E2_ADD_FEATURE
        case 4:
            memcpy(feature_data, reply, 32);
            break;
#endif
        case 5: { // Read the actual descriptors used by this build.
            uint16_t value = ((uint16_t)data[12] << 8) | data[13];
            uint16_t iface = data[14] | ((uint16_t)data[15] << 8);
            uint16_t offset = data[16] | ((uint16_t)data[17] << 8);
            const void *address = NULL;
            uint16_t size = get_usb_descriptor(value, iface, 0xffff, &address);
            memset(reply + 12, 0, 20);
            reply[12] = size;
            reply[13] = size >> 8;
            if (address && offset < size) {
                uint16_t count = size - offset;
                if (count > 18) count = 18;
                memcpy(reply + 14, (const uint8_t *)address + offset, count);
            }
            break;
        }
        case 6:
            memset(reply + 12, 0, 20);
            reply[12] = E2_CASE_INDEX;
#ifdef E2_ADD_FEATURE
            reply[13] = 4;
#endif
            reply[14] = RAW_INTERFACE;
#ifdef SHARED_EP_ENABLE
            reply[15] = SHARED_INTERFACE;
#else
            reply[15] = 0xff;
#endif
            reply[16] = 0xff;
            break;
        default:
            reply[6] = 1;
    }
    replaced_hid_send(reply, sizeof(reply));
    return true;
}

void e2_task(void) {
    if (boot_pending && timer_elapsed32(boot_at) >= 500) {
        boot_pending = false;
        // WB32's bootloader implementation sets its magic word and resets.
        // Do not call eeconfig_disable() or the vendor's QK_BOOT handler.
        bootloader_jump();
    }
}
