import 'package:flutter/material.dart';
import 'package:flutter_driver/driver_extension.dart';

void main() => startCounter();

void startCounter({List<CommandExtension> commands = const []}) {
  enableFlutterDriverExtension(
    handler: (message) async => message ?? '',
    commands: commands,
  );
  WidgetsBinding.instance.ensureSemantics();
  runApp(const MaterialApp(home: Counter()));
}

class Counter extends StatefulWidget {
  const Counter({super.key});

  @override
  State<Counter> createState() => _CounterState();
}

class _CounterState extends State<Counter> {
  int count = 0;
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
            child: const Text('Increment'),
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
