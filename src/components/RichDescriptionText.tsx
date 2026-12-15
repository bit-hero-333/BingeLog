import React from 'react';
import { Text, StyleProp, TextStyle, ColorValue, Linking } from 'react-native';

interface RichDescriptionTextProps {
  text: string;
  expanded: boolean;
  style?: StyleProp<TextStyle>;
  linkColor: ColorValue;
  numberOfLinesWhenCollapsed?: number;
}

interface TextSegment {
  text: string;
  bold?: boolean;
  italic?: boolean;
  url?: string;
}

function cleanRawDescription(raw: string): string {
  let cleaned = raw.replace(/\r\n/g, '\n');

  // Convert common HTML breaks/paragraphs before stripping tags
  cleaned = cleaned
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<\/?p[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  // Decode common HTML entities
  cleaned = cleaned
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

  // Replace horizontal rule lines like ___ or --- with blank lines
  cleaned = cleaned.replace(/^[ \t]*(?:_{3,}|-{3,}|\*{3,})[ \t]*$/gm, '');

  // Trim trailing whitespace on lines and collapse excessive blank lines
  cleaned = cleaned
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
}

const INLINE_TOKEN_REGEX = /(\*\*[^*\n]+?\*\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*[^*\n]+?\*)/g;

function parseInlineMarkdown(input: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;
  INLINE_TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INLINE_TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: input.slice(lastIndex, match.index) });
    }

    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      segments.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('[') && token.includes('](')) {
      const linkMatch = token.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        segments.push({ text: linkMatch[1], url: linkMatch[2] });
      } else {
        segments.push({ text: token });
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      segments.push({ text: token.slice(1, -1), italic: true });
    } else {
      segments.push({ text: token });
    }

    lastIndex = INLINE_TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex) });
  }

  return segments;
}

/**
 * Renders cleaned descriptions supporting Markdown bold (**text**), italic (*text*),
 * clickable hyperlinks ([label](https://...)), and clean HTML stripping inside a single
 * Text node so React Native `numberOfLines` truncation behaves consistently.
 */
export function RichDescriptionText({
  text,
  expanded,
  style,
  linkColor,
  numberOfLinesWhenCollapsed = 4,
}: RichDescriptionTextProps) {
  const cleaned = cleanRawDescription(text || '');
  if (!cleaned) return null;

  const segments = parseInlineMarkdown(cleaned);

  return (
    <Text
      selectable={true}
      style={style}
      numberOfLines={expanded ? undefined : numberOfLinesWhenCollapsed}>
      {segments.map((seg, idx) => {
        if (seg.url) {
          const targetUrl = seg.url;
          return (
            <Text
              key={idx}
              style={{
                color: linkColor,
                fontWeight: '600',
                textDecorationLine: 'underline',
              }}
              onPress={() => void Linking.openURL(targetUrl)}>
              {seg.text}
            </Text>
          );
        }
        if (seg.bold) {
          return (
            <Text key={idx} style={{ fontWeight: '700' }}>
              {seg.text}
            </Text>
          );
        }
        if (seg.italic) {
          return (
            <Text key={idx} style={{ fontStyle: 'italic' }}>
              {seg.text}
            </Text>
          );
        }
        return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
      })}
    </Text>
  );
}
