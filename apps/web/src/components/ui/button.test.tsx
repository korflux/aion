// Prova da altura do botão do kit (padrão do celular, regra "Tamanho e toque"): cada tamanho tem a altura do desktop e a do celular; altura dada pela tela
// substitui as duas, e altura por container query tira só a do celular. Renderização no servidor, sem DOM; a medida real é do navegador (E2E e captura).
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from './button';

const classesOf = (element: React.ReactElement) => /class="([^"]*)"/.exec(renderToStaticMarkup(element))![1]!.split(' ');

describe('Button: altura e área de toque', () => {
  it('cada tamanho leva a altura do desktop, a do celular e a área de toque de 44', () => {
    expect(classesOf(<Button>Salvar</Button>)).toEqual(expect.arrayContaining(['touch-hit', 'h-9', 'max-md:h-10']));
    expect(classesOf(<Button size="sm">Negar</Button>)).toEqual(expect.arrayContaining(['h-8', 'max-md:h-9']));
    // Ícone de 36 no desktop (densidade de mouse do catálogo do web, W10) e 40 no celular.
    expect(classesOf(<Button size="icon" aria-label="Fechar" />)).toEqual(expect.arrayContaining(['size-9', 'max-md:size-10']));
  });

  it('a altura dada pela tela vale em todas as larguras', () => {
    const classes = classesOf(<Button className="fixed h-12 rounded-full">Novo agente</Button>);
    expect(classes).toContain('h-12');
    expect(classes.filter((item) => /^(max-md:)?h-(9|10)$/.test(item))).toEqual([]);
  });

  it('altura por container query mantém a do desktop e tira só a do celular', () => {
    const classes = classesOf(<Button size="sm" className="@max-2xl/panel:size-10">Histórico</Button>);
    expect(classes).toEqual(expect.arrayContaining(['h-8', '@max-2xl/panel:size-10']));
    expect(classes).not.toContain('max-md:h-9');
  });

  it('min-h e altura só do celular não substituem a do tamanho', () => {
    expect(classesOf(<Button className="min-h-10 max-md:h-12">Tarefa</Button>)).toEqual(expect.arrayContaining(['h-9', 'min-h-10', 'max-md:h-12']));
  });
});
