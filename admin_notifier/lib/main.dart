import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'src/api.dart';
import 'src/config.dart';
import 'src/controller.dart';
import 'src/push.dart';
import 'src/session_store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  const config = AppConfig.fromEnvironment;
  final push = await FirebasePush.init(config);
  final controller = AppController(
    api: AdminApi(baseUrl: config.apiBaseUrl),
    store: SecureSessionStore(),
    push: push,
  );
  runApp(AdminNotifierApp(controller: controller, config: config));
  await controller.start();
}

class AdminNotifierApp extends StatelessWidget {
  const AdminNotifierApp({
    super.key,
    required this.controller,
    required this.config,
  });

  final AppController controller;
  final AppConfig config;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'إشعارات الإدارة',
      debugShowCheckedModeBanner: false,
      locale: const Locale('ar'),
      supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: ThemeData(colorSchemeSeed: kBrand, useMaterial3: true),
      home: HomeScreen(controller: controller, config: config),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.controller, required this.config});

  final AppController controller;
  final AppConfig config;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) widget.controller.refresh();
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final c = widget.controller;
        return Scaffold(
          appBar: AppBar(title: const Text('إشعارات الإدارة — مجرة الأوتاكو')),
          body: SafeArea(
            child: switch (c.state) {
              SessionState.loading => const Center(
                child: CircularProgressIndicator(),
              ),
              SessionState.loggedOut => LoginForm(controller: c),
              SessionState.expired => LoginForm(controller: c, expired: true),
              SessionState.active => StatusView(
                controller: c,
                config: widget.config,
              ),
            },
          ),
        );
      },
    );
  }
}

class LoginForm extends StatefulWidget {
  const LoginForm({super.key, required this.controller, this.expired = false});

  final AppController controller;
  final bool expired;

  @override
  State<LoginForm> createState() => _LoginFormState();
}

class _LoginFormState extends State<LoginForm> {
  late final TextEditingController _phone = TextEditingController(
    text: widget.controller.lastPhone ?? '',
  );
  final TextEditingController _password = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  @override
  void dispose() {
    _phone.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    await widget.controller.login(_phone.text, _password.text);
    if (mounted) _password.clear();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return Form(
      key: _formKey,
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          if (widget.expired)
            const InfoBanner(
              key: Key('expired-banner'),
              color: Color(0xFFFFE9E6),
              icon: Icons.notifications_off_outlined,
              text: 'انتهت جلسة الدخول — الإشعارات متوقّفة على هذا الهاتف.\nسجّل الدخول من جديد لتعود.',
            ),
          const SizedBox(height: 8),
          Text(
            'دخول المسؤول',
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 4),
          const Text('بنفس رقم الهاتف وكلمة المرور التي تدخل بها لوحة التحكم.'),
          const SizedBox(height: 24),
          TextFormField(
            key: const Key('phone'),
            controller: _phone,
            keyboardType: TextInputType.phone,
            textDirection: TextDirection.ltr,
            decoration: const InputDecoration(
              labelText: 'رقم الهاتف',
              hintText: '07XXXXXXXXX',
              border: OutlineInputBorder(),
            ),
            validator: (v) =>
                (v == null || v.trim().isEmpty) ? 'أدخل رقم الهاتف' : null,
          ),
          const SizedBox(height: 16),
          TextFormField(
            key: const Key('password'),
            controller: _password,
            obscureText: true,
            decoration: const InputDecoration(
              labelText: 'كلمة المرور',
              border: OutlineInputBorder(),
            ),
            validator: (v) =>
                (v == null || v.isEmpty) ? 'أدخل كلمة المرور' : null,
            onFieldSubmitted: (_) => _submit(),
          ),
          const SizedBox(height: 16),
          if (c.error != null)
            Text(
              c.error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          const SizedBox(height: 16),
          FilledButton(
            key: const Key('login'),
            onPressed: c.busy ? null : _submit,
            child: c.busy
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Text('دخول'),
          ),
        ],
      ),
    );
  }
}

class StatusView extends StatelessWidget {
  const StatusView({super.key, required this.controller, required this.config});

  final AppController controller;
  final AppConfig config;

  String _date(DateTime d) {
    String two(int n) => n.toString().padLeft(2, '0');
    return '${d.year}/${two(d.month)}/${two(d.day)} ${two(d.hour)}:${two(d.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    final c = controller;
    final exp = c.sessionExpiresAt;
    return RefreshIndicator(
      onRefresh: c.refresh,
      child: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          Text(
            'مرحباً ${c.username ?? ''}',
            style: Theme.of(context).textTheme.titleLarge,
          ),
          if (exp != null) ...[
            const SizedBox(height: 4),
            Text(
              'تنتهي الجلسة في ${_date(exp)} — بعدها تتوقّف الإشعارات حتى تسجّل الدخول من جديد.',
              textDirection: TextDirection.rtl,
            ),
          ],
          const SizedBox(height: 24),
          if (!c.push.available)
            const InfoBanner(
              color: Color(0xFFFFF4D6),
              icon: Icons.warning_amber_outlined,
              text: 'هذه النسخة بُنيت بلا إعداد Firebase — لا يمكن تفعيل الإشعارات فيها.',
            )
          else if (c.serverPushConfigured == false)
            const InfoBanner(
              color: Color(0xFFFFF4D6),
              icon: Icons.warning_amber_outlined,
              text:
                  'الإشعارات غير مُعدّة على الخادم بعد — لن يصل شيء حتى تُضبط.',
            ),
          Card(
            child: SwitchListTile(
              key: const Key('push-switch'),
              title: const Text('إشعارات هذا الهاتف'),
              subtitle: Text(
                c.pushEnabled
                    ? 'مفعّلة: طلبات جديدة، طلبات الحسابات، طلبات التوفّر، جدولة المنتجات'
                    : 'متوقّفة',
              ),
              value: c.pushEnabled,
              onChanged: c.busy || !c.push.available
                  ? null
                  : (on) => on ? c.enable() : c.disable(),
            ),
          ),
          const SizedBox(height: 8),
          const Text(
            'أنواع الإشعارات التي تصلك تُضبط من لوحة التحكم (إعدادات الإشعارات)، وتصلك فقط '
            'للأقسام التي تملك صلاحيتها.',
            style: TextStyle(fontSize: 13),
          ),
          if (c.error != null) ...[
            const SizedBox(height: 12),
            Text(
              c.error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ],
          if (c.info != null) ...[
            const SizedBox(height: 12),
            Text(c.info!, style: const TextStyle(color: Colors.green)),
          ],
          const SizedBox(height: 24),
          OutlinedButton.icon(
            onPressed: () => openDashboardUrl(config),
            icon: const Icon(Icons.open_in_browser),
            label: const Text('فتح لوحة التحكم'),
          ),
          const SizedBox(height: 12),
          TextButton.icon(
            key: const Key('logout'),
            onPressed: c.busy ? null : c.logout,
            icon: const Icon(Icons.logout),
            label: const Text('تسجيل الخروج'),
          ),
        ],
      ),
    );
  }
}

class InfoBanner extends StatelessWidget {
  const InfoBanner({
    super.key,
    required this.color,
    required this.icon,
    required this.text,
  });

  final Color color;
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(icon),
          const SizedBox(width: 12),
          Expanded(child: Text(text)),
        ],
      ),
    );
  }
}
