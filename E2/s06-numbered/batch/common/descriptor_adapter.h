// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include "usb_descriptor.h"
#include "usb_report_handling.h"
#include <string.h>
// One numbered report occupies exactly RAW_EPSIZE=32 USB bytes.
_Static_assert(RAW_EPSIZE == 32, "Numbered TLC transport requires 32-byte Raw endpoints");
static const uint8_t __attribute__((used)) e2_numbered_raw_report[] = {0x06,0x60,0xff,0x09,0x61,0xa1,0x01,0x85,0x01,0x09,0x62,0x15,0x00,0x26,0xff,0x00,0x95,0x1f,0x75,0x08,0x81,0x02,0x09,0x63,0x15,0x00,0x26,0xff,0x00,0x95,0x1f,0x75,0x08,0x91,0x02,0xc0};
#ifdef E2_ADD_COLLECTION
static const uint8_t __attribute__((used)) e2_numbered_extra_collection[] = {0x06,0x62,0xff,0x09,0x01,0xa1,0x01,0x85,0x02,0x09,0x03,0x15,0x00,0x26,0xff,0x00,0x75,0x08,0x95,0x1f,0xb1,0x02,0xc0};
#endif
static uint8_t _Alignas(4) __attribute__((used)) e2_feature_wire[32] = {2};
static uint16_t e2_numbered_descriptor(const void **address) {
    static uint8_t report[80];
    uint16_t size=sizeof(e2_numbered_raw_report);
    memcpy(report,e2_numbered_raw_report,size);
#ifdef E2_ADD_COLLECTION
    memcpy(report+size,e2_numbered_extra_collection,sizeof(e2_numbered_extra_collection));
    size+=sizeof(e2_numbered_extra_collection);
#endif
    *address=report;return size;
}
void get_usb_descriptor_kb(const uint16_t value,const uint16_t index,const uint16_t length,const void **const address,uint16_t *size) {
    (void)length;
    const uint8_t type=value>>8;
    const void *raw=NULL;
    const uint16_t raw_size=e2_numbered_descriptor(&raw);
    if(type==0x22 && index==RAW_INTERFACE){*address=raw;*size=raw_size;return;}
    if(type==0x02 && *address && *size<=256){
        static uint8_t config[256];memcpy(config,*address,*size);
        uint8_t current=0xff;
        for(uint16_t p=0;p+2<=*size;){
            uint8_t n=config[p];if(n<2||p+n>*size)break;
            if(config[p+1]==4 && n>=9)current=config[p+2];
            if(config[p+1]==0x21 && n>=9 && current==RAW_INTERFACE){config[p+7]=raw_size;config[p+8]=raw_size>>8;}
            p+=n;
        }
        *address=config;
    }else if(type==0x21 && index==RAW_INTERFACE && *address && *size==9){
        static uint8_t hid[9];memcpy(hid,*address,9);hid[7]=raw_size;hid[8]=raw_size>>8;*address=hid;
    }
}
bool __real_usb_get_report_cb(USBDriver *driver);
bool __wrap_usb_get_report_cb(USBDriver *driver) {
#ifdef E2_ADD_COLLECTION
    const uint8_t *s=driver->setup;
    const uint16_t iface=s[4]|((uint16_t)s[5]<<8);
    if(s[1]==1 && s[3]==3 && s[2]==2 && iface==RAW_INTERFACE){
        usbSetupTransfer(driver,e2_feature_wire,sizeof(e2_feature_wire),NULL);return true;
    }
#endif
    return __real_usb_get_report_cb(driver);
}

