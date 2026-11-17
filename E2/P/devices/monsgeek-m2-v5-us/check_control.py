#!/usr/bin/env python3
"""Exercise the actual command handler with a host C compiler; no USB access."""
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
HEADER = r'''
#pragma once
#include <stdint.h>
#include <stdbool.h>
#define RAW_INTERFACE 1
#define SHARED_EP_ENABLE
#define SHARED_INTERFACE 2
#define TRANSPORT_USB 1
uint32_t timer_read32(void);
uint32_t timer_elapsed32(uint32_t start);
void bootloader_jump(void);
int get_transport(void);
uint16_t get_usb_descriptor(uint16_t value, uint16_t iface, uint16_t length, const void **address);
'''
TEST = r'''
#include "quantum.h"
#include "e2lab.h"
#include <assert.h>
#include <string.h>
#include <stdio.h>
static uint32_t now;
static int transport = TRANSPORT_USB, sends, boots;
static uint8_t response[32];
static const uint8_t descriptor[] = {4,3,'A',0};
uint32_t timer_read32(void) { return now; }
uint32_t timer_elapsed32(uint32_t start) { return now - start; }
void bootloader_jump(void) { ++boots; }
int get_transport(void) { return transport; }
void replaced_hid_send(uint8_t *data, uint8_t length) {
    assert(length == 32); memcpy(response, data, 32); ++sends;
}
uint16_t get_usb_descriptor(uint16_t value, uint16_t iface, uint16_t length, const void **address) {
    assert(length == 0xffff);
    if (value == 0x0301 && iface == 0) { *address = descriptor; return 4; }
    *address = 0; return 0;
}
static void packet(uint8_t *data, uint8_t opcode) {
    memset(data, 0, 32); memcpy(data, "E2HL", 4); data[4] = 1; data[5] = opcode;
    memcpy(data + 8, "1234", 4);
}
static void exchange(uint8_t *data) {
    int previous = sends; assert(e2_command(data,32)); assert(sends == previous + 1);
    assert(response[5] == (data[5] | 128)); assert(!memcmp(response + 8, data + 8, 4));
}
int main(void) {
    uint8_t data[32] = {0};
    assert(!e2_command(data,32)); // VIA traffic falls through.
    packet(data,3); memcpy(data+12,"BOOT",4);
    assert(!e2_command(data,31)); data[4]=2; assert(!e2_command(data,32));
    data[4]=1; transport=2; assert(e2_command(data,32)); assert(!sends);
    now=1000; e2_task(); assert(!boots); transport=TRANSPORT_USB;
    packet(data,1); memset(data+12,0x5a,20); exchange(data);
    assert(!memcmp(response+12,data+12,20));
    packet(data,2); exchange(data); assert(!strcmp((char *)response+12,"E2_M2_S00:v1"));
    packet(data,5); data[12]=3; data[13]=1; data[16]=2; exchange(data);
    assert(response[12]==4 && response[14]=='A' && response[15]==0);
    data[16]=4; exchange(data); assert(response[14]==0);
    data[13]=99; exchange(data); assert(response[12]==0);
    packet(data,6); exchange(data); assert(response[14]==1 && response[15]==2);
    packet(data,4); exchange(data); assert(response[6]==1);
    packet(data,3); exchange(data); assert(response[6]==2);
    now+=1000; e2_task(); assert(!boots);
    memcpy(data+12,"BOOT",4); now=UINT32_MAX-250; exchange(data);
    assert(!response[6] && !boots); // Acknowledgement precedes reset.
    now+=499; e2_task(); assert(!boots);
    exchange(data); // Repeated requests must not postpone the pending jump.
    now+=1; e2_task(); assert(boots==1);
    now+=1000; e2_task(); assert(boots==1);
    puts("PASS: VIA passthrough, USB gate, nonce/PING/INFO, descriptor bounds, BOOT guard/ack/delay/wraparound");
}
'''

with tempfile.TemporaryDirectory() as folder:
    path = Path(folder)
    (path / 'quantum.h').write_text(HEADER)
    for name in ('usb_descriptor.h', 'transport.h'):
        (path / name).write_text('#include "quantum.h"\n')
    (path / 'test.c').write_text(TEST)
    executable = path / 'check-control'
    subprocess.run(['cc', '-std=c11', '-Wall', '-Wextra', '-Werror', '-I' + folder,
                    '-I' + str(HERE / 'firmware'), str(HERE / 'firmware/e2lab.c'),
                    str(path / 'test.c'), '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
