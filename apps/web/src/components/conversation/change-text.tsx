// O texto de "Lembrou: ..." e "Aprendeu: ..." (C6 do plano da conversa): do resumo do diff (até 3 linhas que mudaram, `diffLines` do servidor) sai uma frase com a primeira linha que
// entrou e quantas mais mudaram. Sem linha nova, a mudança foi só apagar. O texto vem do bot, é não confiável e entra como texto (o React o escapa).
import type { DiffLine } from '@aion/shared';
import Link from 'next/link';

/** Marcador de lista ou título no começo da linha: ruído numa frase corrida. */
const plain = (line: string): string => line.replace(/^\s*([-*+]|#+|\d+[.)])\s+/, '').trim();

export function ChangeText({ verb, removedVerb, lines, href, linkLabel }: { verb: string; removedVerb: string; lines: readonly DiffLine[]; href: string; linkLabel: string }) {
  const changed = lines.filter((line) => line.kind !== 'same' && plain(line.text) !== '');
  const added = changed.filter((line) => line.kind === 'add');
  const shown = added[0] ?? changed[0];
  const more = (added.length > 0 ? added : changed).length - 1;
  return (
    <Link href={href} title={linkLabel} className="line-clamp-2 underline-offset-4 hover:text-fg hover:underline">
      <span className="sr-only">{linkLabel}. </span>
      {shown === undefined ? verb : `${added.length > 0 ? verb : removedVerb}: ${plain(shown.text)}`}
      {more > 0 ? ` e mais ${more}` : ''}
    </Link>
  );
}
