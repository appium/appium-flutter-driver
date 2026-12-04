import '../dart/drag_commands.dart';
import '../dart/get_text_command.dart';
import 'lib/main.dart';

void main() =>
    startCounter(commands: [DragCommandExtension(), GetTextCommandExtension()]);
