import { expect, test } from '@jest/globals';
import { SampleLoader } from '../src/replay/sampleLoader';
import { shortcutFor } from '../desktop/src/workspace';
test('replay can retry a failed read and ignores a superseded request', async () => {
  let release!: (s:number[])=>void;
  const stale = new Promise<number[]>(r=>release=r);
  let retry = false;
  const loader = new SampleLoader<number>(async id=>id===1?stale:retry?[2,3]:Promise.reject(Error('disk')),1);
  const older = loader.open(1);
  await loader.open(2);
  expect(loader.get()).toMatchObject({status:'failed',tripId:2,error:'disk'});
  retry=true; await loader.retry(); release([1]); await older;
  expect(loader.get()).toEqual({status:'loaded',tripId:2,samples:[2,3]});
});
test('focused buttons and replay slider own Space and arrow keys', () => {
  const key = (key:string)=>({key,ctrlKey:false,metaKey:false,shiftKey:false,altKey:false});
  expect(shortcutFor(key(' '),{tagName:'BUTTON'})).toBeNull();
  expect(shortcutFor(key('ArrowLeft'),{tagName:'DIV',role:'slider'})).toBeNull();
  expect(shortcutFor(key(' '),{tagName:'BODY'})).toBe('playPause');
});
