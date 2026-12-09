// The drawer's top line: the whale and how many people have DSH Go open right
// now, the figures rolling as the count changes (lib/state/app_pulse_state.dart).
// Until a count has arrived (offline, or the share host out of reach) it is the
// wordmark.

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/l10n.dart';
import '../../state/app_pulse_state.dart';
import '../common/sliding_number.dart';
import '../theme/theme.dart';
import 'brand_mark.dart';

class DrawerPulse extends ConsumerWidget {
  const DrawerPulse({super.key, this.height = 19});

  /// As [BrandLockup.height].
  final double height;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final scheme = Theme.of(context).colorScheme;
    final pulse = ref.watch(appPulseProvider).value;
    final size = height * 0.95;
    return AnimatedSwitcher(
      duration: AppMotion.of(context, AppMotion.quick),
      layoutBuilder: (current, previous) => Stack(
        alignment: AlignmentDirectional.centerStart,
        children: [...previous, ?current],
      ),
      child: pulse == null
          ? BrandLockup(key: const ValueKey('brand'), height: height)
          : Tooltip(
              key: const ValueKey('online'),
              message: l10n.pulseOnlineToday(pulse.today),
              child: Semantics(
                label: l10n.pulseOnlineSemantics(pulse.online, pulse.today),
                excludeSemantics: true,
                child: BrandLockup(
                  height: height,
                  // Figures stand on the cap band, as 「DSH」 does.
                  label: '0',
                  word: Row(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.baseline,
                    textBaseline: TextBaseline.alphabetic,
                    children: [
                      SlidingNumber(pulse.online, style: AppType.wordmark(size: size, color: scheme.onSurface)),
                      SizedBox(width: size * 0.3),
                      Text(
                        l10n.pulseOnline,
                        style: TextStyle(fontSize: size * 0.74, color: scheme.onSurfaceVariant),
                      ),
                    ],
                  ),
                ),
              ),
            ),
    );
  }
}
