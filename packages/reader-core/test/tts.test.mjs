import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_CHUNK_CHARS, normalizeSpeechText, stripSpeechAnnotations, splitSpeechText, buildSpeechSegments,
  listChineseVoices, listLocalMandarinVoices, isMandarinVoice, pickVoice, createSpeechController,
} from '../lib/tts.js';

// ---------- 文本切分 ----------

test('normalizeSpeechText: 去缺字、行间补停顿、合并空白', () => {
  assert.equal(normalizeSpeechText('诗曰：\n\n'), '诗曰：');
  assert.equal(normalizeSpeechText('甲\n乙'), '甲，乙');
  assert.equal(normalizeSpeechText('甲。\n乙'), '甲。乙');
  assert.equal(normalizeSpeechText('甲□乙'), '甲乙');
  assert.equal(normalizeSpeechText('  a \t  b  '), 'a b');
  assert.equal(normalizeSpeechText('□□□'), '');
  assert.equal(normalizeSpeechText(null), '');
});

test('normalizeSpeechText: 朗读跳过【…】脂批夹注，保留曲牌名', () => {
  const line = '列位看官：你道此书从何而来？说起根由虽近荒唐，【甲戌侧批：自站地步。自首荒唐，妙！】细按则深有趣味。';
  assert.equal(normalizeSpeechText(line), '列位看官：你道此书从何而来？说起根由虽近荒唐，细按则深有趣味。');
  // 金瓶梅里的曲牌名没有标点，不会被当成批注去掉
  assert.equal(normalizeSpeechText('【驻云飞】'), '【驻云飞】');
  assert.equal(normalizeSpeechText('【二字触目凄凉之至！】'), '');
  assert.equal(stripSpeechAnnotations('甲【庚辰眉批：妙！】乙'), '甲乙');
  assert.equal(stripSpeechAnnotations(null), '');
});

test('splitSpeechText: 按句末标点切句，收尾引号跟着上一句', () => {
  assert.deepEqual(
    splitSpeechText('甲乙。丙丁！」戊己？庚辛'),
    ['甲乙。', '丙丁！」', '戊己？', '庚辛'],
  );
  assert.deepEqual(splitSpeechText('……好！什么？！'), ['……', '好！', '什么？！']);
  assert.deepEqual(splitSpeechText(''), []);
  assert.deepEqual(splitSpeechText('没有标点'), ['没有标点']);
});

test('splitSpeechText: 长句按逗号切，每片不超上限且不丢字', () => {
  const text = '一二三四五，六七八九十，甲乙丙丁戊，己庚辛壬癸，子丑寅卯辰，巳午未申酉。';
  const parts = splitSpeechText(text, 16);
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(p.length <= 16, p);
  assert.equal(parts.join(''), text);
});

test('splitSpeechText: 没有标点的超长文本被硬切，不丢字', () => {
  const text = '甲乙丙丁戊己庚辛壬癸'.repeat(5); // 50 字
  const parts = splitSpeechText(text, 12);
  assert.ok(parts.length >= 5);
  for (const p of parts) assert.ok(p.length <= 12, p);
  assert.equal(parts.join(''), text);
});

test('splitSpeechText: 默认上限与常量一致', () => {
  const text = '啊'.repeat(MAX_CHUNK_CHARS + 20) + '。';
  const parts = splitSpeechText(text);
  for (const p of parts) assert.ok(p.length <= MAX_CHUNK_CHARS, p);
  assert.equal(parts.join(''), text);
});

test('buildSpeechSegments: 保留段落索引，跳过只有缺字的空段', () => {
  const segs = buildSpeechSegments(['甲。乙。', '□□', '丙丁。']);
  assert.deepEqual(segs, [
    { paragraph: 0, text: '甲。' },
    { paragraph: 0, text: '乙。' },
    { paragraph: 2, text: '丙丁。' },
  ]);
  assert.deepEqual(buildSpeechSegments([]), []);
  assert.deepEqual(buildSpeechSegments(null), []);
});

// ---------- 音色选择 ----------

const VOICES = [
  { name: 'English', lang: 'en-US', voiceURI: 'en', localService: true, default: true },
  { name: 'Mei-Jia', lang: 'zh-TW', voiceURI: 'tw', localService: true, default: false },
  { name: 'Ting-Ting', lang: 'zh-CN', voiceURI: 'cn-local', localService: true, default: false },
  { name: 'Chinese Online', lang: 'zh-CN', voiceURI: 'cn-online', localService: false, default: false },
  { name: 'Sinji', lang: 'zh-HK', voiceURI: 'hk', localService: true, default: false },
];

test('listChineseVoices: 只留中文音色，普通话本地优先', () => {
  const zh = listChineseVoices(VOICES);
  assert.deepEqual(zh.map((v) => v.voiceURI), ['cn-local', 'cn-online', 'tw', 'hk']);
  assert.deepEqual(listChineseVoices([]), []);
  assert.deepEqual(listChineseVoices([{ name: 'x', lang: 'en-US' }]), []);
});

test('listLocalMandarinVoices: 只留本地普通话音色，去掉在线/台湾/香港/外语', () => {
  const list = listLocalMandarinVoices(VOICES);
  assert.deepEqual(list.map((v) => v.voiceURI), ['cn-local']);
  assert.deepEqual(
    listLocalMandarinVoices([
      { name: 'Google 普通话', lang: 'cmn-CN', voiceURI: 'cmn', localService: true },
    ]).map((v) => v.voiceURI),
    ['cmn'],
  );
  // 设备上有 Tingting / Yu-shu 时，只保留这两个，其它普通话音色（Li-mu 等）去掉
  assert.deepEqual(
    listLocalMandarinVoices([
      { name: 'Li-mu', lang: 'zh-CN', voiceURI: 'lm', localService: true },
      { name: 'Yu-shu', lang: 'zh-CN', voiceURI: 'ys', localService: true },
      { name: 'Tingting', lang: 'zh-CN', voiceURI: 'tt', localService: true },
      { name: 'Ting-Ting', lang: 'zh-CN', voiceURI: 'tt2', localService: true },
      { name: 'Mei-Jia', lang: 'zh-TW', voiceURI: 'tw', localService: true },
      { name: 'Google 普通话', lang: 'cmn-CN', voiceURI: 'cmn', localService: true },
    ]).map((v) => v.voiceURI),
    ['tt2', 'tt', 'ys'],
  );
  assert.equal(isMandarinVoice({ lang: 'zh-TW' }), false);
  assert.equal(isMandarinVoice({ lang: 'zh-HK' }), false);
  assert.equal(isMandarinVoice({ lang: 'zh-CN' }), true);
  assert.deepEqual(listLocalMandarinVoices([{ name: 'x', lang: 'zh-CN', voiceURI: 'y', localService: false }]), []);
});

test('pickVoice: 指定音色优先，否则自动挑中文音色；没有中文音色返回 null', () => {
  assert.equal(pickVoice(VOICES, 'hk').voiceURI, 'hk');
  assert.equal(pickVoice(VOICES, 'missing').voiceURI, 'cn-local');
  assert.equal(pickVoice(VOICES, '').voiceURI, 'cn-local');
  assert.equal(pickVoice([{ name: 'English', lang: 'en-US', voiceURI: 'en' }], 'x'), null);
  assert.equal(pickVoice([], ''), null);
});

// ---------- 播放控制器（假 synth / Utterance） ----------

class FakeUtterance {
  constructor(text) {
    this.text = text;
  }
}

function makeSynth(voices = []) {
  return {
    voices,
    spoken: [],
    cancels: 0,
    current: null,
    speaking: false,
    pending: false,
    getVoices() { return this.voices; },
    speak(u) {
      this.spoken.push(u);
      this.current = u;
      this.speaking = true;
    },
    cancel() {
      this.cancels += 1;
      this.speaking = false;
      this.current = null;
    },
  };
}

function makeController(opts = {}) {
  const synth = opts.synth || makeSynth(opts.voices);
  const events = [];
  let finished = 0;
  const errors = [];
  const ctl = createSpeechController({
    synth,
    Utterance: FakeUtterance,
    rate: opts.rate,
    voiceURI: opts.voiceURI,
    onChange: (info) => events.push(info),
    onFinish: () => { finished += 1; },
    onError: (msg) => errors.push(msg),
  });
  return { ctl, synth, events, errors, stats: () => ({ finished: finished }) };
}

const SEGS = buildSpeechSegments(['甲。乙。', '丙丁。']);

test('controller: 从指定段落起逐句朗读，读完触发 onFinish 并回到 idle', () => {
  const { ctl, synth, events, stats } = makeController();
  assert.equal(ctl.supported, true);
  assert.equal(ctl.start(SEGS, { paragraph: 1, rate: 1.25 }), true);

  let info = ctl.getInfo();
  assert.equal(info.state, 'playing');
  assert.equal(info.index, 2);
  assert.equal(info.paragraph, 1);
  assert.equal(info.paragraphOrdinal, 1);
  assert.equal(info.paragraphTotal, 2);
  assert.equal(synth.spoken.length, 1);
  assert.equal(synth.spoken[0].text, '丙丁。');
  assert.equal(synth.spoken[0].rate, 1.25);
  assert.equal(synth.spoken[0].lang, 'zh-CN');

  synth.current.onend();
  assert.equal(stats().finished, 1);
  assert.equal(ctl.getInfo().state, 'idle');
  assert.equal(ctl.getInfo().total, 0);
  assert.equal(events[events.length - 1].state, 'idle');
});

test('controller: 多句多段顺序推进，段落变化会通知', () => {
  const { ctl, synth, events, stats } = makeController();
  ctl.start(SEGS);
  assert.equal(synth.spoken[0].text, '甲。');
  synth.current.onend();
  assert.equal(synth.spoken[1].text, '乙。');
  assert.equal(ctl.getInfo().paragraph, 0);
  synth.current.onend();
  assert.equal(synth.spoken[2].text, '丙丁。');
  assert.equal(ctl.getInfo().paragraph, 1);
  assert.equal(events[events.length - 1].paragraph, 1);
  synth.current.onend();
  assert.equal(stats().finished, 1);
  assert.equal(ctl.getInfo().state, 'idle');
});

test('controller: 暂停会取消语音，继续时重读当前句；toggle 往返', () => {
  const { ctl, synth } = makeController();
  ctl.start(SEGS);
  assert.equal(synth.spoken[0].text, '甲。');

  ctl.pause();
  assert.equal(ctl.getInfo().state, 'paused');
  assert.equal(synth.cancels, 1);
  assert.equal(ctl.getInfo().index, 0);

  ctl.toggle();
  assert.equal(ctl.getInfo().state, 'playing');
  assert.equal(synth.spoken.length, 2);
  assert.equal(synth.spoken[1].text, '甲。');

  synth.current.onend();
  assert.equal(synth.spoken[2].text, '乙。');
  assert.equal(ctl.toggle(), true);
  assert.equal(ctl.getInfo().state, 'paused');
});

test('controller: stop 之后旧语音的回调失效', () => {
  const { ctl, synth, stats } = makeController();
  ctl.start(SEGS);
  const old = synth.current;
  ctl.stop();
  assert.equal(ctl.getInfo().state, 'idle');
  assert.equal(ctl.getInfo().index, -1);
  old.onend();
  old.onerror({ error: 'not-allowed' });
  assert.equal(synth.spoken.length, 1);
  assert.equal(stats().finished, 0);
});

test('controller: 上一段 / 下一段（暂停时同步跳转，播放时稍后播新段）', async () => {
  const { ctl, synth } = makeController();
  ctl.start(SEGS, { paragraph: 1 });
  ctl.pause();
  assert.equal(ctl.getInfo().paragraph, 1);

  assert.equal(ctl.prevParagraph(), true);
  assert.equal(ctl.getInfo().paragraph, 0);
  assert.equal(ctl.getInfo().index, 0);
  assert.equal(ctl.nextParagraph(), true);
  assert.equal(ctl.getInfo().paragraph, 1);
  assert.equal(ctl.nextParagraph(), false);

  // 第一段再按「上一段」：回到第一段开头
  ctl.prevParagraph();
  assert.equal(ctl.prevParagraph(), true);
  assert.equal(ctl.getInfo().index, 0);

  // 播放中按下一段：取消旧语音，等待后播新段
  ctl.resume();
  const before = synth.spoken.length;
  assert.equal(ctl.nextParagraph(), true);
  assert.equal(ctl.getInfo().paragraph, 1);
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(synth.spoken.length, before + 1);
  assert.equal(synth.spoken[synth.spoken.length - 1].text, '丙丁。');
});

test('controller: 指定音色生效，音色不可用时退回默认再试一次', () => {
  const synth = makeSynth(VOICES);
  const { ctl, errors } = makeController({ synth, voiceURI: 'tw' });
  ctl.start(SEGS);
  assert.equal(synth.current.voice.voiceURI, 'tw');
  assert.equal(synth.current.lang, 'zh-TW');

  // 选中音色报错 -> 去掉 voice 重试当前句
  synth.current.onerror({ error: 'voice-unavailable' });
  assert.equal(synth.spoken.length, 2);
  assert.equal(synth.spoken[1].text, '甲。');
  assert.equal(synth.spoken[1].voice, undefined);
  assert.equal(synth.spoken[1].lang, 'zh-CN');
  assert.equal(errors.length, 0);

  // 再失败就停止并报错
  synth.current.onerror({ error: 'voice-unavailable' });
  assert.equal(ctl.getInfo().state, 'idle');
  assert.equal(errors.length, 1);
});

test('controller: not-allowed 等错误会停止并回调 onError；canceled 被忽略', () => {
  const { ctl, synth, errors } = makeController();
  ctl.start(SEGS);
  synth.current.onerror({ error: 'canceled' });
  assert.equal(ctl.getInfo().state, 'playing');
  synth.current.onerror({ error: 'interrupted' });
  assert.equal(ctl.getInfo().state, 'playing');
  synth.current.onerror({ error: 'not-allowed' });
  assert.equal(ctl.getInfo().state, 'idle');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /允许朗读/);
});

test('controller: 语速与音色可运行时更新，空片段列表启动失败', () => {
  const synth = makeSynth(VOICES);
  const { ctl } = makeController({ synth });
  assert.equal(ctl.start([]), false);
  assert.equal(ctl.start(null), false);

  ctl.setRate(1.5);
  ctl.start(SEGS);
  assert.equal(synth.current.rate, 1.5);
  assert.equal(synth.current.voice.voiceURI, 'cn-local');

  ctl.setVoice('hk');
  synth.current.onend();
  assert.equal(synth.current.voice.voiceURI, 'hk');
});

test('controller: 浏览器不支持朗读时降级为空实现', () => {
  const ctl = createSpeechController({ synth: null, Utterance: null });
  assert.equal(ctl.supported, false);
  assert.equal(ctl.start(SEGS), false);
  assert.equal(ctl.getInfo().state, 'idle');
  ctl.pause();
  ctl.resume();
  ctl.stop();
  assert.deepEqual(ctl.getVoices(), []);
  assert.equal(ctl.toggle(), false);
});
