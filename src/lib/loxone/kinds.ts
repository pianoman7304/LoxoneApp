/** Human names for Loxone control types (P1-1e, P1-6): the raw type name ("LightControllerV2") is an expert detail, never UI copy. */
const KIND: Record<string, string> = {
  LightControllerV2: 'Light', LightController: 'Light', Dimmer: 'Dimmer', EIBDimmer: 'Dimmer', Switch: 'Switch', TimedSwitch: 'Timed switch', Pushbutton: 'Button',
  Jalousie: 'Blind', Window: 'Window', WindowMonitor: 'Window monitor', Gate: 'Gate', Alarm: 'Alarm', AlarmClock: 'Alarm clock', IRoomControllerV2: 'Thermostat', IRoomController: 'Thermostat',
  Meter: 'Energy meter', InfoOnlyAnalog: 'Sensor', InfoOnlyDigital: 'Status', TextState: 'Info', PresenceDetector: 'Presence', Intercom: 'Intercom', IntercomV2: 'Intercom',
  CentralLightController: 'All lights', CentralJalousie: 'All blinds', CentralGate: 'All gates', CentralAlarm: 'Alarm (central)', CentralWindow: 'All windows', CentralAudioZone: 'All audio',
  Ventilation: 'Ventilation', ClimateController: 'Climate controller', EnergyManager: 'Energy manager', EnergyManager2: 'Energy manager', Wallbox2: 'EV charger', Spotprice: 'Energy price',
  SmokeAlarm: 'Smoke alarm', Sauna: 'Sauna', Pool: 'Pool', Daytimer: 'Schedule', Webpage: 'Web page', Slider: 'Slider', UpDownLeftRight: 'Remote', ColorPickerV2: 'Colour', AudioZoneV2: 'Audio',
};

/** "EnergyFlowMonitor" -> "Energy flow monitor" for types without an entry above */
export function humanizeType(type: string): string {
  const words = type.replace(/V\d+$/, '').replace(/\d+$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return words ? words[0].toUpperCase() + words.slice(1).toLowerCase() : 'Device';
}

export function kindLabel(type: string): string { return KIND[type] ?? humanizeType(type); }
