// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "usb_descriptor.h"
#include "usb_report_handling.h"
#include <string.h>

/* Feature GET_REPORT is challenged through the unchanged Raw HID channel.
 * A separate transfer reads the same 32 bytes through the advertised feature. */
static uint8_t _Alignas(4) e2_feature_data[32];
static const uint8_t __attribute__((unused)) e2_feature_items[] = {
    0x09,0x64,0x15,0x00,0x26,0xff,0x00,0x75,0x08,0x95,0x20,0xb1,0x02
};
static const uint8_t __attribute__((unused)) e2_collection[] = {
    0x06,0x62,0xff,0x09,0x01,0xa1,0x01,
    0x09,0x03,0x15,0x00,0x26,0xff,0x00,0x75,0x08,0x95,0x20,0xb1,0x02,0xc0
};
#ifdef E2_ADD_INTERFACE
/* A HID interface has an interrupt IN endpoint, backed by QMK's console
 * endpoint. Its feature report is served by the wrapper below. */
static const uint8_t e2_interface_report[] = {
    0x06,0x62,0xff,0x09,0x01,0xa1,0x01,
    0x09,0x02,0x15,0x00,0x26,0xff,0x00,0x75,0x08,0x95,0x20,0x81,0x02,
    0x09,0x03,0xb1,0x02,0xc0
};
#endif

static uint16_t e2_raw_report(const void **address) {
    static uint8_t buffer[192];
    extern const USB_Descriptor_HIDReport_Datatype_t RawReport[];
    extern USB_Descriptor_Configuration_t ConfigurationDescriptor;
    const void *original = RawReport;
    uint16_t size = ConfigurationDescriptor.Raw_HID.HIDReportLength;
    if (!original || size + sizeof(e2_collection) + sizeof(e2_feature_items) > sizeof(buffer)) return 0;
    memcpy(buffer, original, size);
#ifdef E2_ADD_COLLECTION
    memcpy(buffer + size, e2_collection, sizeof(e2_collection));
    size += sizeof(e2_collection);
#endif
#ifdef E2_ADD_FEATURE
    /* Insert before the original top-level END_COLLECTION. */
    memcpy(buffer + size - 1, e2_feature_items, sizeof(e2_feature_items));
    size += sizeof(e2_feature_items);
    buffer[size - 1] = 0xc0;
#endif
    *address = buffer;
    return size;
}

void get_usb_descriptor_kb(const uint16_t value, const uint16_t index, const uint16_t length,
                           const void **const address, uint16_t *size) {
    (void)length;
    uint8_t type = value >> 8;
    uint16_t raw_size = 0;
    const void *raw = NULL;
    if (type == 0x02 || ((type == 0x21 || type == 0x22) && index == RAW_INTERFACE))
        raw_size = e2_raw_report(&raw);
    if (type == 0x22 && index == RAW_INTERFACE) {
        *address = raw; *size = raw_size; return;
    }
#ifdef E2_ADD_INTERFACE
    if (type == 0x22 && index == CONSOLE_INTERFACE) {
        *address = e2_interface_report; *size = sizeof(e2_interface_report); return;
    }
#endif
    if (type == 0x02 && *address && *size <= 256) {
        static uint8_t config[256];
        memcpy(config, *address, *size);
        uint8_t current = 0xff;
        for (uint16_t p = 0; p + 2 <= *size;) {
            uint8_t n = config[p];
            if (n < 2 || p + n > *size) break;
            if (config[p + 1] == 4 && n >= 9) current = config[p + 2];
            if (config[p + 1] == 0x21 && n >= 9) {
                uint16_t report_size = 0;
                if (current == RAW_INTERFACE) report_size = raw_size;
#ifdef E2_ADD_INTERFACE
                if (current == CONSOLE_INTERFACE) report_size = sizeof(e2_interface_report);
#endif
                if (report_size) { config[p + 7] = report_size; config[p + 8] = report_size >> 8; }
            }
            p += n;
        }
        *address = config;
    } else if (type == 0x21 && *address && *size == 9) {
        static uint8_t hid[9];
        memcpy(hid, *address, 9);
        uint16_t report_size = index == RAW_INTERFACE ? raw_size : 0;
#ifdef E2_ADD_INTERFACE
        if (index == CONSOLE_INTERFACE) report_size = sizeof(e2_interface_report);
#endif
        if (report_size) { hid[7] = report_size; hid[8] = report_size >> 8; }
        *address = hid;
    }
}

bool __real_usb_get_report_cb(USBDriver *driver);
bool __wrap_usb_get_report_cb(USBDriver *driver) {
    uint8_t *s = driver->setup;
    uint16_t iface = s[4] | ((uint16_t)s[5] << 8);
    (void)iface;
    bool feature_interface = false;
#if defined(E2_ADD_COLLECTION) || defined(E2_ADD_FEATURE)
    feature_interface = iface == RAW_INTERFACE;
#endif
#ifdef E2_ADD_INTERFACE
    feature_interface = iface == CONSOLE_INTERFACE;
#endif
    if (s[1] == 1 && s[3] == 3 && s[2] == 0 && feature_interface) {
        usbSetupTransfer(driver, e2_feature_data, sizeof(e2_feature_data), NULL);
        return true;
    }
    return __real_usb_get_report_cb(driver);
}
