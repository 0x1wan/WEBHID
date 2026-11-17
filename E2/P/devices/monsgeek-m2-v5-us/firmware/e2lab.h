// SPDX-License-Identifier: GPL-2.0-or-later
#pragma once
#include <stdbool.h>
#include <stdint.h>

bool e2_command(uint8_t *data, uint8_t length);
void e2_task(void);
