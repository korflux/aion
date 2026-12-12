<div align="center">

<img src="docs/media/capa.png" alt="Faísca, o mascote do Aion, acima do logotipo aion" width="720">

### Seus agentes trabalhando por você, em segundo plano, e pedindo licença antes de agir.

Aion é um app web auto-hospedado de agentes autônomos para uma pessoa só. Cada agente tem nome, conversa, Alma, Biblioteca, ferramentas
e tarefas programadas, roda no seu servidor mesmo com o app fechado e pede a sua aprovação antes de qualquer ação que mexa no mundo real.

[![Licença: FSL-1.1-ALv2](https://img.shields.io/badge/licen%C3%A7a-FSL--1.1--ALv2-3B82F6)](LICENSE.md)
![Node 24](https://img.shields.io/badge/Node-24-5FA04E?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-PWA-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-banco%2C%20fila%20e%20agenda-4169E1?logo=postgresql&logoColor=white)
![Fastify](https://img.shields.io/badge/API-Fastify-000000?logo=fastify&logoColor=white)

[Recursos](#recursos) · [Capturas](#capturas) · [Como funciona](#como-funciona) · [Começar](#começar) · [Licença](#licença)

<br>

<img src="docs/media/demo-aprovacao.gif" alt="Demonstração: o dono pede para enviar um e-mail, o agente trabalha, pede aprovação, o dono permite e o agente conclui" width="880">

</div>

## Por que o Aion

A maioria dos assistentes de IA responde e esquece. O Aion foi feito para **delegar trabalho**: você cria agentes com um papel
(e-mail, finanças, notícias, viagens), dá um nome a cada um, conecta as suas contas e deixa que eles executem, sozinhos ou em
horários agendados. Cada agente guarda na **Alma** quem ele é, o objetivo dele e como você quer que ele trabalhe, e reescreve esse
texto conforme aprende. O controle fica com você: toda ação externa passa por uma regra de aprovação aplicada no servidor, cada
decisão fica auditada e cada aprendizado da Alma pode ser desfeito.

- **Seu servidor, seus dados.** Um dono, uma instalação. Chaves de API criptografadas no banco e nunca enviadas ao navegador.
- **Autônomo de verdade.** Os agentes rodam no worker, retomam do ponto exato depois de uma aprovação ou de um reinício e não
  dependem da aba aberta.
- **Permissão por ação.** "Permitir uma vez", "Sempre permitir" ou "Negar", por agente ou global, inclusive direto na notificação
  do celular.

## Recursos

| | |
|---|---|
| **Agentes com perfil** | Cada agente tem nome, cor, uma conversa contínua e um perfil com quatro abas: Tarefas, Aprovações, Biblioteca e Alma. |
| **Alma que aprende** | Instruções e objetivo num texto versionado de até 10.000 caracteres, que o agente reescreve sozinho e você desfaz pelo cartão (ou desliga "Aprende sozinha"). Memória versionada e Regras Globais que valem para todos. |
| **Aprovações no servidor** | Ações externas pausam a execução e pedem aprovação com os parâmetros legíveis. A regra do agente prevalece sobre a global, e as globais ficam em Permissões. |
| **Tarefas programadas** | Diárias, semanais, mensais ou por dia útil, com fuso próprio, dentro de cada agente. O agente cria a tarefa quando você pede; você recusa ou edita pelo cartão. |
| **Conectores (Composio)** | Gmail, Google Calendar, Notion, GitHub e centenas de outros apps, com várias contas por app e liberação conta a conta por agente. |
| **Biblioteca** | Docs em Markdown com editor visual, tabelas relacionais e arquivos de cada agente, com versões restauráveis, busca e envio direto de arquivos. |
| **Python no sandbox** | `run_python` via Pyodide num serviço isolado e opcional, sem rede, com limites de tempo e memória. Gráficos viram anexos. |
| **Busca na web** | Pesquisa e leitura de páginas, com o conteúdo externo sempre tratado como dado não confiável. |
| **Anexos e ditado** | JPEG, PDF, DOCX, XLSX, JSON e texto; ditado pelo reconhecimento de voz do navegador. |
| **Notificações push** | Aviso por conversa e por aprovação, com Aprovar e Recusar na própria notificação e conteúdo opcional. |
| **Vários modelos** | OpenCode Go e Anthropic, escolha de modelo e esforço por conversa, curadoria do catálogo e relatório de custo por token. |
| **Contexto enxuto** | Compactação com checkpoint estruturado, cache de contexto do provedor e catálogo de ferramentas por grupos, para gastar menos. |
| **PWA e celular** | Instalável no Android e no desktop, com o perfil do agente em tela própria no celular, Configurações num modal só e tema escuro. |

## Capturas

<table>
  <tr>
    <td width="50%"><img src="docs/media/inicio.png" alt="Início com saudação, campo de mensagem com a escolha do agente, aprovação pendente e lista de agentes"><br><sub><b>Início.</b> Escreva para qualquer agente, veja as pendências e a última novidade de cada um.</sub></td>
    <td width="50%"><img src="docs/media/aprovacao.png" alt="Conversa do agente Financeiro com um cartão de aprovação pendente para enviar e-mail e o perfil do agente ao lado"><br><sub><b>Aprovação.</b> A execução pausa e mostra exatamente o que o agente quer fazer.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/rotina.png" alt="Conversa do agente Notícias com o cartão de uma tarefa diária criada e a aba Tarefas do perfil ao lado"><br><sub><b>Tarefas.</b> O agente cria a tarefa na hora; você recusa ou edita pelo cartão.</sub></td>
    <td><img src="docs/media/tarefas.png" alt="Editor da tarefa Notícias do mercado com agenda diária, próximas execuções e últimas execuções"><br><sub><b>Editor da tarefa.</b> Agenda, fuso, limites e as próximas execuções, dentro do agente.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/alma.png" alt="Alma do agente Estudos com o texto do objetivo, o aprendizado recente e a chave Aprende sozinha"><br><sub><b>Alma.</b> Quem o agente é e o que busca, com o que ele aprendeu sozinho e o Desfazer.</sub></td>
    <td><img src="docs/media/biblioteca.png" alt="Biblioteca do agente Viagens com uma tabela e um doc, filtros por tipo e busca"><br><sub><b>Biblioteca.</b> Docs, tabelas e arquivos de cada agente, com busca e envio direto.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/doc.png" alt="Doc em Markdown com tabela de roteiro de viagem e lista de pendências"><br><sub><b>Docs.</b> Markdown com editor visual, versões e acesso por agente.</sub></td>
    <td><img src="docs/media/configuracoes.png" alt="Modal de Configurações na seção Permissões com as regras globais por ação"><br><sub><b>Configurações.</b> Um modal com oito seções; em Permissões, a regra global de cada ação.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/celular-inicio.png" alt="Início no celular" width="260">
  &nbsp;&nbsp;
  <img src="docs/media/celular-aprovacao.png" alt="Aprovação pendente no celular" width="260">
</p>

<sub>Capturas geradas com dados de demonstração e modelo simulado (`pnpm --filter @aion/web media:readme`).</sub>

## Como funciona

```mermaid
flowchart LR
  subgraph Navegador
    W[Web Next.js / PWA]
  end
  subgraph Servidor
    A[API Fastify]
    K[Worker]
    P[(PostgreSQL<br/>dados, fila e agenda)]
    S[Sandbox Python<br/>opcional]
  end
  M[Provedores de modelo<br/>OpenCode Go, Anthropic]
  C[Composio<br/>Gmail, Calendar, Notion...]
  F[FCM push]

  W -- "/api, sessão e CSRF" --> A
  A <--> P
  K <--> P
  K --> M
  K -- "ação aprovada" --> C
  K --> S
  K --> F
```

1. Você escreve a um agente, no Início ou na conversa dele; a API grava e enfileira no PostgreSQL.
2. O worker monta o contexto (Alma, memória, Regras Globais e histórico), chama o modelo e executa as ferramentas pedidas.
3. Uma ação externa sem regra de "permitir" pausa a execução e vira um cartão de aprovação, com aviso no celular.
4. Aprovada, a execução retoma do ponto exato; o resultado entra na conversa como resposta ou cartão, e o que o agente aprendeu
   sobre o trabalho pode ir para a Alma dele.

O navegador só fala com a API. Chamadas aos provedores e ao Composio, e as chaves deles, ficam exclusivamente no servidor.

## Começar

**Requisitos:** Node 24, pnpm (via Corepack) e um PostgreSQL. Os testes sobem um PostgreSQL embarcado e não precisam dele.

```bash
git clone <url-deste-repositório> aion && cd aion
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env   # preencha DATABASE_URL, AION_OWNER_EMAIL, AION_OWNER_PASSWORD e AION_MASTER_KEY
```

Gere a chave mestra com `openssl rand -base64 32` e **guarde uma cópia fora do servidor**: sem ela, as chaves gravadas no banco
não podem ser lidas. Depois, cada serviço num terminal:

```bash
pnpm --filter @aion/api dev      # http://localhost:3001, aplica as migrations ao subir
pnpm --filter @aion/worker dev   # executa os agentes e as tarefas programadas
pnpm --filter @aion/web dev      # http://localhost:3000
```

Entre com o e-mail e a senha do dono e cadastre as chaves dos provedores e do Composio em **Configurações → Conexões**.

**Produção:** quatro serviços construídos por Dockerfile (`api`, `worker`, `web` e o `sandbox` opcional), web na raiz e API em
`/api` na mesma origem. `AION_PUBLIC_ORIGIN` é obrigatória em produção. O passo a passo completo, com variáveis por serviço,
push, sandbox, backup e migrations, está em [`docs/operacao.md`](docs/operacao.md).

## Segurança

- Sessão por cookie `HttpOnly`, `Secure` e `SameSite`, renovada pelo uso e revogável por aparelho; 2FA por TOTP opcional.
- CSRF por `Origin` e token em toda escrita; CSP com nonce, HSTS e demais cabeçalhos em todas as respostas.
- Chaves de API com AES-256-GCM sob a chave mestra do ambiente, exibidas só mascaradas.
- Limite de tentativas de login por IP e global, limites de taxa por rota e de tamanho de corpo.
- Conteúdo de web, e-mail e conectores entregue ao modelo dentro de uma moldura de dado não confiável.
- Auditoria das ações sensíveis sem registrar segredos nem conteúdo das conversas.

Encontrou uma vulnerabilidade? Abra um [security advisory privado](../../security/advisories/new) em vez de uma issue pública.

## Desenvolvimento

Monorepo pnpm em TypeScript:

| Pasta | Papel |
|---|---|
| `apps/web` | Next.js (PWA): interface e E2E com Playwright e axe |
| `apps/api` | Fastify: rotas HTTP e SSE, aplica as migrations ao iniciar |
| `apps/worker` | Execuções dos agentes, tarefas programadas, push e jobs de retenção |
| `apps/sandbox` | Serviço opcional do Python (Pyodide) |
| `packages/core` | Regras do sistema: banco, migrations, motor de execução, aprovações, memória, rotinas, tabelas e docs |
| `packages/shared` | Schemas Zod, tipos e códigos de erro compartilhados |

```bash
pnpm -r typecheck && pnpm -r lint
pnpm test                          # unitários e de integração (PostgreSQL embarcado)
pnpm --filter @aion/web test:e2e   # pilha de produção com provedor, Composio e push simulados
```

## Licença

O Aion é **source-available** sob a [Functional Source License 1.1, com licença futura Apache 2.0](LICENSE.md)
(FSL-1.1-ALv2). Não é open source no sentido da OSI enquanto a restrição vale, e vira Apache 2.0 dois anos depois de cada versão
publicada.

| Pode | Não pode |
|---|---|
| Usar no seu servidor, para você ou dentro da sua empresa | Vender o Aion, ou um serviço com a mesma função, a terceiros |
| Ler, estudar, modificar e redistribuir o código com a licença | Oferecer o Aion como SaaS ou produto concorrente |
| Usar em ensino e pesquisa não comerciais | Usar o nome Aion e a Faísca como marca de outro produto |
| Prestar serviços a quem usa o Aion dentro da licença | |

Quer usar o Aion de um jeito que a licença não cobre? Abra uma issue e conversamos.

<div align="center">
<br>
<sub>Feito por <a href="https://github.com/korflux">korflux</a></sub>
</div>
