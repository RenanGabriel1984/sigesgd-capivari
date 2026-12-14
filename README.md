# SIGESGD Capivari

**Sistema Integrado de Gestão de Estoque — Secretaria de Gestão e Governo Digital**  
Prefeitura Municipal de Capivari — SP.

Aplicação web responsiva para gestão integrada de materiais, estoque, lotes, localizações, entradas, saídas, solicitações, devoluções, transferências, inventários, consumo interno e relatórios gerenciais da SGGD.

> **Estado do projeto:** versão funcional em fase de preparação para implantação operacional. A publicação efetiva e a configuração do ambiente devem ser confirmadas no painel Freebuff e no Convex antes da liberação aos usuários.

## Objetivo

Manter uma fonte confiável e auditável para o ciclo dos materiais da SGGD, desde o recebimento até a distribuição e o consumo, preservando o histórico das operações e a rastreabilidade por produto, lote, área e local de armazenamento.

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Frontend | React 19, TypeScript, Vite 7 |
| Backend e banco | Convex |
| Autenticação | Convex Auth |
| Interface | Tailwind CSS 4, Radix UI e componentes do projeto |
| Roteamento | React Router 7 |
| Gráficos | Recharts |
| Documentos | XML, PDF, OCR e armazenamento Convex |
| Testes | Vitest |
| Gerenciador de pacotes | Bun |

## Módulos disponíveis no código principal

- Autenticação, usuários, perfis e permissões (RBAC).
- Cadastro de produtos, categorias, fornecedores e organizações.
- Estoque, lotes e locais de armazenamento.
- Entradas de materiais, itens de entrada e documentos fiscais.
- Movimentações, saídas, solicitações, reservas e devoluções.
- Transferências entre locais.
- Inventário físico e ajustes auditados.
- Gestão de Água Mineral.
- Consumo Interno, incluindo Água Mineral, Produtos de Limpeza e Copa e Cozinha.
- Relatórios, indicadores e exportações.
- Registros de auditoria.

A presença de um módulo no código não substitui o teste operacional no ambiente publicado. A homologação de cada processo deve ser registrada com evidência e sem movimentações fictícias no estoque oficial.

## Modelo de estoque e integridade

O sistema mantém registros de saldo, lotes, movimentações e localização. As operações devem preservar a coerência entre quantidade física, quantidade reservada, disponibilidade, lotes e locais.

**Regras para operação segura:**

- Não editar diretamente registros de estoque no banco.
- Não executar rotinas de carga inicial, seed, reset ou migração em produção sem plano aprovado, backup verificado e autorização expressa.
- Registrar entradas, saídas, devoluções e transferências pelos fluxos próprios do aplicativo.
- Investigar divergências com os registros de auditoria antes de corrigir dados.
- Não usar ambiente histórico/desenvolvimento como substituto do banco de produção.

## Ambientes

O projeto utiliza GitHub para versionamento, Freebuff para hospedagem da aplicação e Convex para backend e banco de dados.

A configuração do frontend deve apontar para o deployment Convex de produção aprovado pela administração do sistema. O deployment histórico/desenvolvimento deve permanecer separado e não deve ser configurado como backend da aplicação oficial.

Não registrar neste arquivo URLs privadas, tokens, senhas, chaves ou valores de variáveis de ambiente.

## Pré-requisitos de desenvolvimento

- Bun (versão compatível com o workflow de CI).
- Acesso autorizado ao repositório GitHub.
- Acesso ao projeto Convex de desenvolvimento.

## Desenvolvimento local

```bash
bun install --frozen-lockfile
bun dev
```

Para iniciar ou alterar um backend Convex local/de desenvolvimento, use somente o deployment explicitamente destinado a desenvolvimento:

```bash
bun convex dev
```

Não execute comandos de deploy do Convex contra produção como parte de testes locais.

## Validação técnica

```bash
# Testes automatizados
bun run test

# TypeScript e build de produção
bun run build

# Análise estática
bun run lint
```

O workflow de qualidade executa instalação com lockfile congelado, testes e build. O resultado deve ser verificado na execução correspondente ao commit candidato à implantação.

## Variáveis de ambiente

| Variável | Finalidade |
|---|---|
| `VITE_CONVEX_URL` | URL pública do deployment Convex utilizado pelo frontend |
| `CONVEX_DEPLOYMENT` | Identificação do deployment Convex em comandos de desenvolvimento/implantação |
| `CONVEX_SITE_URL` | URL do site Convex usada pelos fluxos de autenticação |

Os valores devem ser configurados nos ambientes próprios do Freebuff/Convex. Nunca incluir segredos em commits, issues, logs ou documentação pública. Arquivos `.env` e `.env.local` não devem ser versionados.

## Checklist de implantação

A liberação operacional deve ocorrer somente depois de registrar:

1. **Código:** commit candidato identificado; PRs relevantes revisadas; CI, testes, TypeScript e build aprovados.
2. **Backend:** confirmação de que o Freebuff oficial usa a URL Convex de produção correta, sem apontar para ambiente histórico ou de desenvolvimento.
3. **Dados:** backup recente e verificável; conferência somente leitura dos dados de produção; nenhuma carga, migração ou reset não autorizado.
4. **Acesso:** login administrativo testado; usuários e perfis conferidos; contas sem autorização sem acesso.
5. **Aplicação publicada:** domínio oficial abrindo a versão candidata; navegação, menus, autenticação e operações essenciais verificadas no ambiente publicado.
6. **Operação assistida:** primeiros lançamentos reais acompanhados e conferidos; procedimento de suporte e registro de incidentes definido.

O checklist é um controle de liberação, não uma declaração automática de que todos os itens já foram executados. Registre data, responsável, commit e evidências de cada verificação.

## Política de mudanças após a implantação

Depois da liberação, evitar refatorações e funcionalidades não solicitadas. Alterações devem responder a defeito reproduzível, requisito administrativo ou necessidade operacional demonstrada. Toda alteração deve passar por revisão, testes e plano de reversão. Mudanças de dados de produção exigem autorização e backup verificado.

## Licença e propriedade

Sistema interno da Prefeitura Municipal de Capivari — Secretaria de Gestão e Governo Digital.


## Decisões operacionais obrigatórias

As decisões abaixo são restrições permanentes do projeto e devem ser respeitadas em qualquer etapa de desenvolvimento, manutenção, implantação ou suporte:

- **TinyFish está fora do escopo de ferramentas autorizadas para este projeto.** Não tentar conectar, iniciar automações, renovar carteira ou solicitar créditos nessa plataforma.
- **Não solicitar ao usuário qualquer pagamento, recarga ou compra de créditos do TinyFish** — nem apresentar links de cobrança como condição para continuar o trabalho. O usuário já decidiu expressamente que não fará esse pagamento; esse assunto não deve ser reaberto.
- Para tarefas no Freebuff, utilizar somente meios de acesso e ferramentas disponíveis que não dependam de pagamento do usuário ao TinyFish. Se não houver um meio autorizado e disponível, informar objetivamente a limitação e seguir com as partes do trabalho que possam ser concluídas sem essa automação.
- **Freebuff permanece a plataforma oficial do projeto.** Não substituir por Vercel, não criar um novo site e não alterar domínio, projeto, backend, dados ou configurações de produção sem autorização expressa.
- Não transformar limitações de ferramentas em tarefas desnecessárias para o usuário. Antes de pedir qualquer ação manual, verificar primeiro as alternativas disponíveis e explicar somente o passo realmente indispensável.

Estas restrições prevalecem sobre sugestões genéricas de automação ou procedimentos de publicação. Qualquer alteração futura deste escopo exige decisão expressa do responsável pelo projeto.
