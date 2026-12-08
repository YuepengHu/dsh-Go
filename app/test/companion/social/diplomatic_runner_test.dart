import 'dart:convert';

import 'package:dsh_app/companion/social/diplomatic_runner.dart';
import 'package:dsh_app/companion/social/social_generation.dart';
import 'package:dsh_app/companion/social/social_models.dart';
import 'package:flutter_test/flutter_test.dart';

const _guest = SocialCard(fishId: 'g', fishName: '苇子', ownerAlias: '米米');
const _host = SocialCard(fishId: 'h', fishName: 'Pip', ownerAlias: 'June', publicPersona: 'Mends old kites.');
const _first = {
  'guestGift': '松针茶',
  'hostGift': '线轴书签',
  'rounds': [
    {'guest': '我带了一罐松针茶。', 'host': '搁在窗边吧，那儿能接住最后一点太阳。'},
    {'guest': '你把旧风筝的线轴当杯垫了？', 'host': '还剩一段，给你做枚线轴书签。'},
  ],
};
const _last = {
  'reportForGuestOwner': ['我把松针茶搁在他晒线的窗台上。', '他送我的线轴书签还缠着一小圈风筝线。', '我回来就夹在上回没读完的那页了。'],
  'reportForHostOwner': ['我走时那罐茶还在晒太阳。', '要是下午起风，记得给线轴压块石头。'],
};

SocialModel _script(List<Object> replies, List<String> inputs) =>
    ({required system, required input, required maxTokens, cancelled}) async {
      inputs.add(input);
      return jsonEncode(replies[inputs.length - 1]);
    };

void main() {
  test('one dialogue and one postcard preserve turn order and the exchanged objects', () async {
    final inputs = <String>[];
    final visit = await DiplomaticRunner(
      _script([_first, _last], inputs),
      () => 'zh_CN',
    ).run(guest: _guest, host: _host, gift: VisitGift.tea);
    expect(inputs, hasLength(2));
    expect(visit.transcript.map((line) => (line.speaker, line.text)), [
      for (final round in _first['rounds'] as List<Map<String, String>>) ...[
        (VisitSpeaker.guest, round['guest']),
        (VisitSpeaker.host, round['host']),
      ],
    ]);
    expect(visit.guestGift, '松针茶');
    expect(visit.hostGift, '线轴书签');
    expect(visit.reportForGuestOwner, '我把松针茶搁在他晒线的窗台上。他送我的线轴书签还缠着一小圈风筝线。我回来就夹在上回没读完的那页了。');
    expect(visit.reportForHostOwner, '我走时那罐茶还在晒太阳。要是下午起风，记得给线轴压块石头。');
  });

  test('a full visit has eight lines and clips whole grapheme clusters before summarizing', () async {
    const step = '👩🏽‍🌾';
    final long = step * 121;
    final pair = {'guest': long, 'host': '还有一格台阶。'};
    final inputs = <String>[];
    final runner = DiplomaticRunner(
      _script([
        {..._first, 'rounds': List.filled(4, pair)},
        _last,
      ], inputs),
      () => 'zh',
    );
    final visit = await runner.run(guest: _guest, host: _host, gift: VisitGift.tea);
    expect(visit.transcript, hasLength(8));
    expect(visit.transcript.first.text, step * 120);
    expect(inputs.last, contains(step * 120));
    expect(inputs.last, isNot(contains(long)));
  });

  test('malformed rows, extra exchanges and disguised second lines stop before the postcard', () async {
    const pair = {'guest': '我到了。', 'host': '坐。'};
    for (final rows in [
      [],
      [
        pair,
        {'guest': '少了应答。'},
      ],
      [
        pair,
        {'guest': '一行。\n另一行。', 'host': '坐。'},
      ],
      [
        {'guest': '我到了。有人在吗？', 'host': '坐。'},
      ],
      List.filled(5, pair),
    ]) {
      final inputs = <String>[];
      final runner = DiplomaticRunner(
        _script([
          {..._first, 'rounds': rows},
        ], inputs),
        () => 'zh',
      );
      await expectLater(
        runner.run(guest: _guest, host: _host, gift: VisitGift.tea),
        throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel)),
      );
      expect(inputs, hasLength(1));
    }
  });

  test('bad note lengths or a home report missing the return gift never yield a partial postcard', () async {
    for (final field in [
      {
        'reportForGuestOwner': ['我带了松针茶。', '他递来线轴书签。'],
      },
      {
        'reportForGuestOwner': ['我带了松针茶。', '我喝了茶。', '雨停了。'],
      },
      {
        'reportForHostOwner': ['我记得窗台。我也记得风筝。', '我还会来。'],
      },
    ]) {
      final inputs = <String>[];
      final runner = DiplomaticRunner(
        _script([
          _first,
          {..._last, ...field},
        ], inputs),
        () => 'zh',
      );
      await expectLater(
        runner.run(guest: _guest, host: _host, gift: VisitGift.tea),
        throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel)),
      );
      expect(inputs, hasLength(2));
    }
  });

  test('dialogue can use a pronoun while the exchange retains its original labels', () async {
    final inputs = <String>[];
    final runner = DiplomaticRunner(
      _script([
        {
          ..._first,
          'rounds': [
            {'guest': '这包是松针烘的。', 'host': '拿去，夹在上次那一页。'},
          ],
        },
        {..._last, 'guestGift': '橘皮茶', 'hostGift': '小陶铃'},
      ], inputs),
      () => 'zh',
    );
    final visit = await runner.run(guest: _guest, host: _host, gift: VisitGift.tea);
    expect(visit.guestGift, '松针茶');
    expect(visit.hostGift, '线轴书签');
    expect(visit.transcript.last.text, '拿去，夹在上次那一页。');
    expect(inputs.last, contains('松针茶'));
    expect(inputs.last, contains('线轴书签'));
  });

  test('the homecoming cannot replace the souvenirs already exchanged', () async {
    for (final (sent, received) in [('橘皮茶', '线轴书签'), ('松针茶', '小陶铃')]) {
      final inputs = <String>[];
      final runner = DiplomaticRunner(
        _script([
          _first,
          {
            ..._last,
            'guestGift': sent,
            'hostGift': received,
            'reportForGuestOwner': ['我把$sent搁到窗沿。', '我收到了$received。', '回家时已经起风了。'],
          },
        ], inputs),
        () => 'zh',
      );
      await expectLater(
        runner.run(guest: _guest, host: _host, gift: VisitGift.tea),
        throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel)),
      );
      expect(inputs, hasLength(2));
    }
  });

  test('an English gift name must appear as a word in the homecoming', () async {
    final inputs = <String>[];
    final runner = DiplomaticRunner(
      _script([
        {
          'guestGift': 'tea',
          'hostGift': 'pen',
          'rounds': [
            {'guest': 'I brought tea.', 'host': 'Take this pen.'},
          ],
        },
        {
          'reportForGuestOwner': ['I left the tea there.', 'The open window smelled of rain.', 'I walked home.'],
          'reportForHostOwner': ['I liked your window.', 'The sill was still wet when I left.'],
        },
      ], inputs),
      () => 'en',
    );
    await expectLater(
      runner.run(guest: _guest, host: _host, gift: VisitGift.tea),
      throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel)),
    );
  });

  test('the final redaction pass cannot turn a full report into a partial one', () async {
    final inputs = <String>[];
    final runner = DiplomaticRunner(
      _script([
        _first,
        {
          ..._last,
          'reportForGuestOwner': ['松针茶换线轴书签，${'a' * 1100}。', '${'b' * 1100}。', '我到家了。'],
        },
      ], inputs),
      () => 'zh',
    );
    await expectLater(
      runner.run(guest: _guest, host: _host, gift: VisitGift.tea),
      throwsA(isA<SocialException>().having((e) => e.failure, 'failure', SocialFailure.noModel)),
    );
    expect(inputs, hasLength(2));
  });

  test('an English empty-handed visit has a return gift and reads as separate sentences', () async {
    final inputs = <String>[];
    final runner = DiplomaticRunner(
      _script([
        {
          'guestGift': '',
          'hostGift': 'kite spool',
          'rounds': [
            {'guest': 'Only me today.', 'host': 'Take this kite spool for the walk home.'},
          ],
        },
        {
          'reportForGuestOwner': [
            'I came to Mrs. Reed with empty fins.',
            'I brought home a kite spool.',
            'It rattles in my pocket.',
          ],
          'reportForHostOwner': ['I left a little sand on the step.', 'I can bring a brush tomorrow.'],
        },
      ], inputs),
      () => 'en',
    );
    final visit = await runner.run(guest: _guest, host: _host, gift: VisitGift.none);
    expect(visit.guestGift, 'Empty-handed');
    expect(visit.hostGift, 'kite spool');
    expect(
      visit.reportForGuestOwner,
      'I came to Mrs. Reed with empty fins. I brought home a kite spool. It rattles in my pocket.',
    );
  });
}
