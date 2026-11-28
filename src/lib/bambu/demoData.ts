/** A realistic X1C mid-print report, used by the demo printer and the tests. */
export function demoReport(): Record<string, any> {
  return {
    print: {
      command: 'push_status',
      msg: 0,
      sequence_id: '2201',
      gcode_state: 'RUNNING',
      gcode_file: '/data/Metadata/plate_1.gcode',
      subtask_name: 'Cable clip v3 (x12)',
      mc_percent: 38,
      mc_remaining_time: 84,
      mc_print_stage: '2',
      stg_cur: 0,
      layer_num: 61,
      total_layer_num: 160,
      nozzle_temper: 219.6,
      nozzle_target_temper: 220,
      bed_temper: 54.9,
      bed_target_temper: 55,
      chamber_temper: 31,
      cooling_fan_speed: '15',
      big_fan1_speed: '6',
      big_fan2_speed: '4',
      heatbreak_fan_speed: '15',
      spd_lvl: 2,
      spd_mag: 100,
      wifi_signal: '-52dBm',
      nozzle_diameter: '0.4',
      nozzle_type: 'hardened_steel',
      sdcard: true,
      print_error: 0,
      hms: [],
      lights_report: [
        { node: 'chamber_light', mode: 'on' },
        { node: 'work_light', mode: 'flashing' },
      ],
      ams: {
        tray_now: '0',
        ams_exist_bits: '1',
        tray_exist_bits: 'f',
        ams: [
          {
            id: '0',
            humidity: '4',
            humidity_raw: '18',
            temp: '27.1',
            tray: [
              {
                id: '0',
                tray_type: 'PLA',
                tray_sub_brands: 'PLA Basic',
                tray_color: 'F07935FF',
                remain: 72,
                nozzle_temp_min: '190',
                nozzle_temp_max: '230',
              },
              {
                id: '1',
                tray_type: 'PLA',
                tray_sub_brands: 'PLA Matte',
                tray_color: '2B2B2DFF',
                remain: 41,
                nozzle_temp_min: '190',
                nozzle_temp_max: '230',
              },
              {
                id: '2',
                tray_type: 'PETG',
                tray_sub_brands: 'PETG HF',
                tray_color: '3DB7A2FF',
                remain: 90,
                nozzle_temp_min: '230',
                nozzle_temp_max: '260',
              },
              {
                id: '3',
                tray_type: 'PLA',
                tray_sub_brands: 'PLA Silk+',
                tray_color: '8A5FC9FF',
                remain: -1,
                nozzle_temp_min: '210',
                nozzle_temp_max: '230',
              },
            ],
          },
        ],
      },
      vt_tray: { id: '254', tray_type: '', tray_color: '00000000', remain: 0 },
    },
  };
}

export function demoVersion(): Record<string, any> {
  return {
    info: {
      command: 'get_version',
      module: [{ name: 'ota', sw_ver: '01.09.01.00', product_name: 'Bambu Lab X1-Carbon' }],
    },
  };
}
