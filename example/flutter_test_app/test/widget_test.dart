import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:flutter_test_app/main.dart';

Future<void> pumpCounter(WidgetTester tester) =>
    tester.pumpWidget(const MaterialApp(home: Counter()));

void main() {
  testWidgets('increments the counter', (tester) async {
    await pumpCounter(tester);
    expect(find.byKey(const ValueKey('count')), findsOneWidget);
    expect(find.text('0'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('increment')));
    await tester.pump();

    expect(find.text('1'), findsOneWidget);
  });

  testWidgets('long press changes the button label', (tester) async {
    await pumpCounter(tester);
    expect(find.text('Increment'), findsOneWidget);

    await tester.longPress(find.byKey(const ValueKey('increment')));
    await tester.pump();

    expect(find.text('Long pressed'), findsOneWidget);
  });

  testWidgets('submitting the text field shows the entered text', (tester) async {
    await pumpCounter(tester);

    await tester.enterText(find.byKey(const ValueKey('field')), 'hello');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pump();

    expect(find.byKey(const ValueKey('submitted')), findsOneWidget);
    expect(find.text('hello'), findsNWidgets(2)); // the field and the label
  });

  testWidgets('the list scrolls to a distant item', (tester) async {
    await pumpCounter(tester);
    expect(find.text('Item 60'), findsNothing);

    await tester.scrollUntilVisible(find.text('Item 60'), 300, scrollable: find.descendant(
      of: find.byKey(const ValueKey('list')),
      matching: find.byType(Scrollable),
    ));

    expect(find.text('Item 60'), findsOneWidget);
  });
}
