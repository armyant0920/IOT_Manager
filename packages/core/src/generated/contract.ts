// 由 scripts/contract.mjs 產生，請勿手動修改。重新產生：pnpm contract:gen
import topics from '../../../../contract/mqtt-topics.json' with { type: 'json' };
import messages from '../../../../contract/messages.json' with { type: 'json' };
import pinFlags from '../../../../contract/pin-flags.json' with { type: 'json' };
import scenarios from '../../../../contract/scenarios.json' with { type: 'json' };
import c_analog from '../../../../contract/components/analog.json' with { type: 'json' };
import c_buzzer from '../../../../contract/components/buzzer.json' with { type: 'json' };
import c_dht22 from '../../../../contract/components/dht22.json' with { type: 'json' };
import c_relay from '../../../../contract/components/relay.json' with { type: 'json' };
import c_switch from '../../../../contract/components/switch.json' with { type: 'json' };
import b_esp32_c3_devkitm_1 from '../../../../contract/boards/esp32-c3-devkitm-1.json' with { type: 'json' };
import b_esp32_c3_supermini from '../../../../contract/boards/esp32-c3-supermini.json' with { type: 'json' };
import b_esp32_devkit_v1_30 from '../../../../contract/boards/esp32-devkit-v1-30.json' with { type: 'json' };
import b_esp32_devkitc_38 from '../../../../contract/boards/esp32-devkitc-38.json' with { type: 'json' };
import b_esp32_s3_devkitc_1 from '../../../../contract/boards/esp32-s3-devkitc-1.json' with { type: 'json' };

export const rawTopics = topics;
export const rawMessages = messages;
export const rawPinFlags = pinFlags;
export const rawScenarios = scenarios;
export const rawComponents: unknown[] = [c_analog, c_buzzer, c_dht22, c_relay, c_switch];
export const rawBoards: unknown[] = [b_esp32_c3_devkitm_1, b_esp32_c3_supermini, b_esp32_devkit_v1_30, b_esp32_devkitc_38, b_esp32_s3_devkitc_1];
