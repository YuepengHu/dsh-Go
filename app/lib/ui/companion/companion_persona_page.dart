// 她的设定: her name, what she calls the person, and who she is: the persona
// text itself, the default one to start from. The app's own rules (the mark
// format her stage reads, the safety lines) are added after it and not shown
// here (companion_state.dart). Everything saves as it is typed.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../companion/companion_state.dart';
import '../../companion/companion_roster.dart';
import '../../l10n/l10n.dart';
import '../providers/provider_widgets.dart';
import '../settings/settings_widgets.dart';
import '../shell/page_frame.dart';

class CompanionPersonaPage extends ConsumerStatefulWidget {
  const CompanionPersonaPage({super.key, this.packName, this.sourceKey, this.whale = true});

  /// Her name in the pack, for the name field's hint and the default persona.
  final String? packName;

  /// The installed pack whose settings this route edits.
  final String? sourceKey;

  /// She is the app's own whale girl, whose default persona is hers.
  final bool whale;

  @override
  ConsumerState<CompanionPersonaPage> createState() => _CompanionPersonaPageState();
}

class _CompanionPersonaPageState extends ConsumerState<CompanionPersonaPage> {
  final _name = TextEditingController();
  final _callMe = TextEditingController();
  final _persona = TextEditingController();
  Timer? _saveTimer;

  CompanionIdentityEditor? _editor;
  String? _nameBefore;
  int _revision = 0, _savedRevision = 0;
  ({int revision, Future<bool> result})? _saving;
  bool _readFailed = false, _saveFailed = false;
  late final CompanionRenamed _renamed;
  bool _leaving = false;

  @override
  void initState() {
    super.initState();
    _renamed = ref.read(companionRenamedProvider.notifier);
    unawaited(_open());
  }

  Future<void> _open() async {
    if (_readFailed) ref.invalidate(companionIdentityReaderProvider);
    try {
      final editor = await CompanionIdentityEditor.open(
        ProviderScope.containerOf(context, listen: false),
        widget.sourceKey,
      );
      if (!mounted) return;
      final identity = editor.value;
      _nameBefore = identity.name;
      _name.text = identity.name ?? '';
      _callMe.text = identity.persona.callMe;
      final custom = identity.persona.custom;
      _persona.text = custom.trim().isNotEmpty ? custom : _defaultFor(identity.name);
      setState(() {
        _editor = editor;
        _readFailed = false;
      });
    } on Object {
      if (mounted) setState(() => _readFailed = true);
    }
  }

  @override
  void dispose() {
    _saveTimer?.cancel();
    // Route removal can also be initiated outside the editor. The writer has
    // already captured its source key and does not read a disposed WidgetRef.
    final saved = _editor != null && _savedRevision != _revision ? _save() : Future.value(true);
    final name = _given(_name.text);
    final target = widget.sourceKey;
    if (name != null && name != _nameBefore) {
      unawaited(
        saved.then((ok) {
          if (ok) _renamed.set(name, sourceKey: target);
        }),
      );
    }
    _name.dispose();
    _callMe.dispose();
    _persona.dispose();
    super.dispose();
  }

  String? _given(String text) => text.trim().isEmpty ? null : text.trim();

  /// The default persona under the name she would go by with [name].
  String _defaultFor(String? name) => companionPersonaPart(name: name ?? widget.packName, whale: widget.whale);

  void _edited() {
    _saveTimer?.cancel();
    setState(() {
      _revision++;
      _saveFailed = false;
    });
    _saveTimer = Timer(const Duration(milliseconds: 400), _save);
  }

  /// What the fields say now: her name, and the persona settings.
  (String?, CompanionPersonaSettings) _values() {
    final name = _given(_name.text);
    // Still the default (under whichever name): nothing of their own to keep.
    final text = _persona.text.trim();
    final own = text == _defaultFor(name).trim() || text == companionPersonaDefault.trim() ? '' : text;
    return (name, CompanionPersonaSettings(custom: own, callMe: _callMe.text.trim()));
  }

  Future<bool> _save() {
    _saveTimer?.cancel();
    final revision = _revision;
    if (revision == _savedRevision) return Future.value(true);
    if (_saving case final pending? when pending.revision == revision) return pending.result;
    final (name, settings) = _values();
    final result = _editor!.save(name, settings).then((saved) {
      if (saved) {
        _savedRevision = revision;
      }
      if (mounted && revision == _revision) setState(() => _saveFailed = !saved);
      if (_saving?.revision == revision) _saving = null;
      return saved;
    });
    _saving = (revision: revision, result: result);
    return result;
  }

  Future<void> _tryLeave() async {
    if (_leaving) return;
    _leaving = true;
    if (!await _save() || !mounted || _savedRevision != _revision) {
      _leaving = false;
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (mounted && _savedRevision == _revision) await Navigator.of(context).maybePop();
      _leaving = false;
    });
  }

  void _reset() {
    setState(() => _persona.text = _defaultFor(_given(_name.text)));
    _edited();
    unawaited(_save());
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return PopScope<void>(
      canPop: _savedRevision == _revision,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) unawaited(_tryLeave());
      },
      child: AppPage.list(
        title: l10n.companionMenuPersona,
        children: [
          if (_readFailed)
            TextButton(onPressed: _open, child: Text('${l10n.companionMemoryLoadFailed} · ${l10n.commonRetry}')),
          if (_saveFailed) Text(l10n.companionMemorySaveFailed),
          SettingsSection(
            children: [
              FormFieldGroup(
                children: [
                  FormFieldBlock(
                    label: l10n.companionPersonaName,
                    helper: l10n.companionPersonaNameHelper,
                    child: TextField(
                      enabled: _editor != null,
                      controller: _name,
                      onChanged: (_) => _edited(),
                      decoration: InputDecoration(hintText: widget.packName, counterText: ''),
                    ),
                  ),
                  FormFieldBlock(
                    label: l10n.companionPersonaCallMe,
                    helper: l10n.companionPersonaCallMeHelper,
                    child: TextField(
                      enabled: _editor != null,
                      controller: _callMe,
                      onChanged: (_) => _edited(),
                      decoration: InputDecoration(hintText: l10n.companionPersonaCallMeHint, counterText: ''),
                    ),
                  ),
                ],
              ),
            ],
          ),
          SettingsSection(
            title: l10n.companionPersonaText,
            footer: Text(l10n.companionPersonaFooter),
            children: [
              FormFieldGroup(
                children: [
                  FormFieldBlock(
                    label: l10n.companionPersonaTextLabel,
                    helper: l10n.companionPersonaTextHelper,
                    trailing: FormSmallButton(
                      label: l10n.companionPersonaReset,
                      onPressed: _editor == null ? null : _reset,
                    ),
                    child: TextField(
                      enabled: _editor != null,
                      controller: _persona,
                      minLines: 10,
                      maxLines: 24,
                      keyboardType: TextInputType.multiline,
                      onChanged: (_) => _edited(),
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(height: 1.5),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    );
  }
}
