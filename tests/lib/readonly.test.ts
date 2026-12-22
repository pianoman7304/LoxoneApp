import { describe, expect, it } from 'vitest';
import { ReadOnlyError, assertCommandAllowed, isCommandAllowed } from '@bramasole/core/loxone/readonly';

const U = '0b2c3d4e-0123-4567-ffff0123456789ab';

describe('read-only guard', () => {
  it('refuses every control command', () => {
    for (const c of [`jdev/sps/io/${U}/changeTo/777`, `jdev/sps/io/${U}/pulse`, `jdev/sps/io/${U}/FullDown`, `jdev/sps/io/${U}/on`, `jdev/sps/io/${U}/50`, `jdev/sps/io/${U}/moveToPosition/50`, `jdev/sps/io/${U}/setComfortTemperature/21`, `/jdev/sps/io/${U}/off`, `dev/sps/io/${U}/open`, `jdev/sps/ios/${U}/on`, `jdev/sps/io/${U}`]) {
      expect(isCommandAllowed(c, true), c).toBe(false);
      expect(() => assertCommandAllowed(c, true)).toThrow(ReadOnlyError);
    }
  });
  it('refuses unknown or dangerous commands (deny by default)', () => {
    for (const c of ['jdev/sys/reboot', 'jdev/sys/enc/abcd', 'jdev/sps/startscene/x', 'jdev/sys/setuserpw', 'jdev/sps/assignmemory', 'jdev/cfg/foo', '']) {
      expect(isCommandAllowed(c, true), c).toBe(false);
    }
  });
  it('allows reads: state, history, statistics, structure, auth, keepalive', () => {
    for (const c of [
      'keepalive', 'jdev/sps/enablebinstatusupdate', 'jdev/sps/LoxAPPversion3', 'data/LoxAPP3.json', `binstatisticdata/${U}/202610`,
      `jdev/sps/getStatisticInfo/${U}`, `jdev/sps/getStatistic/${U}/raw/1/2/all/1/actual`, `jdev/sps/io/${U}/gethistory`, `jdev/sps/io/${U}/state`,
      'jdev/sys/getkey2/oli', 'jdev/sys/getkey', 'jdev/sys/getjwt/h/oli/4/uuid/info', 'authwithtoken/h/oli', 'jdev/sys/refreshjwt/h/oli', 'jdev/sys/keyexchange/abc', 'jdev/sys/getPublicKey', 'jdev/cfg/api',
    ]) expect(isCommandAllowed(c, true), c).toBe(true);
  });
  it('allows everything when read-only is off', () => {
    expect(isCommandAllowed(`jdev/sps/io/${U}/pulse`, false)).toBe(true);
  });
  it('error message never leaks the full uuid', () => {
    try { assertCommandAllowed(`jdev/sps/io/${U}/pulse`, true); } catch (e) { expect((e as Error).message).not.toContain(U); expect((e as Error).message).toContain('Read-only'); }
  });
});
