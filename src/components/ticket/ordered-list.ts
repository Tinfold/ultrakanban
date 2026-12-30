import { OrderedList } from '@tiptap/extension-list'

const tokenizer = OrderedList.config.markdownTokenizer

/**
 * StarterKit's numbered list, without the space its markdown tokenizer leaves before each line of the blocks in an
 * item: it doesn't count the dot of `1. ` as part of the indentation. In a code block that space is text, so the code
 * moved right by one with every save.
 */
export const NumberedList = OrderedList.extend({
  markdownTokenizer: tokenizer && {
    ...tokenizer,
    tokenize: (source, tokens, lexer) =>
      tokenizer.tokenize(source, tokens, {
        ...lexer,
        blockTokens: (text) => lexer.blockTokens(text.replace(/\n[ \t]/g, '\n')),
      }),
  },
})
