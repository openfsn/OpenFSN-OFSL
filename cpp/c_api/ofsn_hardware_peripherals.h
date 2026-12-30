/* 由 OFSL Generator 自动生成的 hardware_peripherals 模块 C API 公开头；请勿手改，改契约请走 .ofsl.ts → IR → IDL。 */
/* Generated C API header for hardware_peripherals. */
#ifndef OFSN_HARDWARE_PERIPHERALS_H
#define OFSN_HARDWARE_PERIPHERALS_H

#include "ofsn_runtime.h"

#ifdef __cplusplus
extern "C" {
#endif




typedef int32_t ofsn_hardware_peripherals_audio_endpoint_direction_t;
#define OFSN_HARDWARE_PERIPHERALS_AUDIO_ENDPOINT_DIRECTION_INPUT (1)
#define OFSN_HARDWARE_PERIPHERALS_AUDIO_ENDPOINT_DIRECTION_OUTPUT (2)
#define OFSN_HARDWARE_PERIPHERALS_AUDIO_ENDPOINT_DIRECTION_DUPLEX (3)


typedef int32_t ofsn_hardware_peripherals_peripheral_bus_kind_t;
#define OFSN_HARDWARE_PERIPHERALS_PERIPHERAL_BUS_KIND_USB (1)
#define OFSN_HARDWARE_PERIPHERALS_PERIPHERAL_BUS_KIND_HID (2)
#define OFSN_HARDWARE_PERIPHERALS_PERIPHERAL_BUS_KIND_BLUETOOTH (3)
#define OFSN_HARDWARE_PERIPHERALS_PERIPHERAL_BUS_KIND_PCI (4)
#define OFSN_HARDWARE_PERIPHERALS_PERIPHERAL_BUS_KIND_VIRTUAL (5)
#define OFSN_HARDWARE_PERIPHERALS_PERIPHERAL_BUS_KIND_UNKNOWN (6)


typedef int32_t ofsn_hardware_peripherals_sensor_kind_t;
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_ACCELEROMETER (1)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_GYROSCOPE (2)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_MAGNETOMETER (3)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_AMBIENT_LIGHT (4)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_PROXIMITY (5)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_TEMPERATURE (6)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_BAROMETER (7)
#define OFSN_HARDWARE_PERIPHERALS_SENSOR_KIND_OTHER (8)



#define OFSN_HARDWARE_PERIPHERALS_ERR_PERIPHERALS_UNAVAILABLE (-70001)

#define OFSN_HARDWARE_PERIPHERALS_ERR_ENUMERATION_FAILED (-70002)



ofsn_status_t ofsn_peripheral_hid_usb_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_peripheral_audio_endpoints_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_peripheral_video_devices_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_peripheral_sensors_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);

ofsn_status_t ofsn_peripheral_summary_list(const ofsn_context_t* context, uint8_t* out_buf, uint64_t out_cap, uint64_t* out_len);



#ifdef __cplusplus
}
#endif

#endif /* OFSN_HARDWARE_PERIPHERALS_H */
