RAW_ENABLE = yes
VIA_ENABLE = no
LTO_ENABLE = no
EXTRALDFLAGS += -Wl,--wrap=usb_get_report_cb -Wl,--undefined=e2_firmware_id
CONSOLE_ENABLE = yes
