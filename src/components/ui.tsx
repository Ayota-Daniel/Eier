/** Text et TextInput en Nunito : à importer à la place de ceux de react-native. */
import { ComponentProps } from 'react';
import { Text as RNText, TextInput as RNTextInput } from 'react-native';
import { FONT } from '../theme';

const base = { fontFamily: FONT };

export function Text({ style, ...rest }: ComponentProps<typeof RNText>) {
  return <RNText {...rest} style={[base, style]} />;
}

export function TextInput({ style, ...rest }: ComponentProps<typeof RNTextInput>) {
  return <RNTextInput {...rest} style={[base, style]} />;
}
