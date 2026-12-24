// Cartão do artefato na conversa e o endereço do painel (phase 14, passo 7; ART-01 e UI-04, A4, A5 e A7). Dois assuntos que andam juntos porque são os dois lados do mesmo link:
//
//   1. O CONTRATO DO ENDEREÇO (puro): o artefato aberto no painel vive na URL da conversa, em `?artefato=<tipo>:<id>` (`doc:<uuid>` ou `table:<uuid>`), para o "Voltar" do navegador
//      e o link colado funcionarem. O cartão ESCREVE esse valor (`artifactKey`) e a conversa o LÊ (`parseArtifactKey`). O valor vem da URL, que o dono pode digitar ou colar, e vira
//      caminho de API dentro do painel: por isso só o formato exato passa (tipo em minúsculas e id que seja UUID); qualquer outra coisa fecha o painel em vez de abrir. `artifactPageHref`
//      é a página própria de cada tipo (`/tabelas/[id]` e `/docs/[id]`), destino do "Abrir em tela inteira".
//   2. `ArtifactLines`: as linhas de "O que mudou" no pé da resposta (C6 do plano da conversa), UMA POR ARTEFATO criado ou alterado nela (`buildEntries`, em `conversation/timeline.ts`, agrupa
//      por execução, tipo e id). É a referência da atividade (`activity.artifacts`, passo 4) desenhada como link, nunca um cartão gravado: por isso não gera push nem bolinha de não lido.
//
// Cada linha tem um LINK para a própria conversa com o `?artefato=` (sem `scroll`: a conversa não pula), então abre no painel com um clique, em nova aba com o botão do meio e continua
// um link para leitor de tela. O nome acessível é "Abrir <tipo> <título>" (à vista, só "Abrir") e o link do artefato que está no painel leva `aria-current`.
import { docIdSchema, tableIdSchema, type ArtifactRef } from '@aion/shared';
import { FileText, Table2 } from 'lucide-react';
import Link from 'next/link';
import type { MouseEvent } from 'react';
import { cn } from '@/lib/cn';

/** Qual artefato: o tipo e o id, o que basta para abri-lo (o título vem da própria tela do artefato). */
export type ArtifactTarget = Pick<ArtifactRef, 'type' | 'id'>;

/** Nome do parâmetro de URL do artefato aberto no painel. */
export const ARTIFACT_PARAM = 'artefato';

/** O valor do `?artefato=` do artefato, e também a chave que distingue uma tabela de um doc de mesmo id. */
export const artifactKey = ({ type, id }: ArtifactTarget): string => `${type}:${id}`;

/** Lê o `?artefato=`: o alvo, ou `null` se o valor está ausente ou fora do formato exato (tipo em minúsculas e id UUID). */
export function parseArtifactKey(value: string | null): ArtifactTarget | null {
  const match = /^(table|doc):([^:]+)$/.exec(value ?? '');
  if (!match) return null;
  const type = match[1] as ArtifactTarget['type'];
  const id = match[2] as string;
  return (type === 'table' ? tableIdSchema : docIdSchema).safeParse(id).success ? { type, id } : null;
}

/** A página própria do artefato, para link direto e para o "Abrir em tela inteira" do painel. */
export const artifactPageHref = ({ type, id }: ArtifactTarget): string => (type === 'table' ? `/tabelas/${id}` : `/docs/${id}`);

/** Como o tipo aparece escrito, no cartão e no painel. */
export const KIND_LABEL: Record<ArtifactTarget['type'], string> = { table: 'Tabela', doc: 'Doc' };

/** Como a conversa liga os cartões ao painel. Quem conhece o caminho da conversa e controla o painel é `useArtifactPanel` (`artifact-panel.tsx`). */
export interface ArtifactLinks {
  /** O endereço da conversa com o artefato aberto no painel (`?artefato=<tipo>:<id>`); só o tipo e o id importam (o perfil também o usa, sem título). */
  hrefOf: (ref: ArtifactTarget) => string;
  /** O `?artefato=` atual, o artefato que está no painel, ou `null`: o cartão dele leva `aria-current`. */
  openKey: string | null;
  /** Clique no cartão. Quem controla o painel pode segurar a navegação (`event.preventDefault()`) para perguntar antes de descartar texto não salvo. */
  onOpen?: (event: MouseEvent<HTMLAnchorElement>, ref: ArtifactRef) => void;
}

/**
 * As linhas dos artefatos em "O que mudou" (itens de lista; a lista é de quem chama). O título vem do servidor e do texto do artefato, então só entra como texto.
 */
export function ArtifactLines({ artifacts, links }: { artifacts: readonly ArtifactRef[]; links: ArtifactLinks }) {
  return artifacts.map((artifact) => {
    const open = artifactKey(artifact) === links.openKey;
    const Icon = artifact.type === 'table' ? Table2 : FileText;
    return (
      <li key={artifactKey(artifact)} className="flex min-h-10 items-center gap-2.5 text-[13px]/[18px] text-muted max-md:min-h-11">
        <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden />
        <span className="min-w-0 flex-1 truncate" title={artifact.title}>
          {KIND_LABEL[artifact.type]} <span className="font-medium text-fg">{artifact.title}</span>
        </span>
        <Link
          href={links.hrefOf(artifact)}
          onClick={(event) => links.onOpen?.(event, artifact)}
          scroll={false}
          prefetch={false}
          aria-current={open ? 'true' : undefined}
          className={cn('inline-flex min-h-9 shrink-0 items-center rounded-md px-0.5 font-medium text-info hover:underline max-md:min-h-11', open && 'text-fg')}
        >
          Abrir
          <span className="sr-only">
            {' '}
            {KIND_LABEL[artifact.type]} {artifact.title}
          </span>
        </Link>
      </li>
    );
  });
}
