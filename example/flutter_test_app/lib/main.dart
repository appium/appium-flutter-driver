import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_driver/driver_extension.dart';
import 'package:flutter_driver/flutter_driver.dart' show driverLog;

void main() => startCounter();

void startCounter({List<CommandExtension> commands = const []}) {
  if (kIsWeb) {
    driverLog = (source, message) => debugPrint('$source: $message');
  }
  enableFlutterDriverExtension(
    handler: (message) async {
      if (message == 'semanticsHandleCount') {
        return WidgetsBinding.instance.debugOutstandingSemanticsHandles.toString();
      }
      return message ?? '';
    },
    commands: commands,
  );
  runApp(const MaterialApp(home: Counter()));
}

class Counter extends StatefulWidget {
  const Counter({super.key});

  @override
  State<Counter> createState() => _CounterState();
}

class _CounterState extends State<Counter> {
  int count = 0;
  bool longPressed = false;
  String submitted = '';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Column(
        children: [
          Text('$count', key: const ValueKey('count')),
          TextField(
            key: const ValueKey('field'),
            onSubmitted: (value) => setState(() => submitted = value),
          ),
          Text(submitted, key: const ValueKey('submitted')),
          TextButton(
            key: const ValueKey('increment'),
            onPressed: () => setState(() => count++),
            onLongPress: () => setState(() => longPressed = true),
            child: Text(longPressed ? 'Long pressed' : 'Increment'),
          ),
          Expanded(
            child: ListView.builder(
              key: const ValueKey('list'),
              itemExtent: 60,
              itemCount: 80,
              itemBuilder: (_, index) => ListTile(title: Text('Item $index')),
            ),
          ),
        ],
      ),
    );
  }
}
