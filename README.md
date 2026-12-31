# Módulo de Diário

Módulo para criação, leitura e organização de diários dentro do Foundry VTT. A proposta é oferecer uma experiência visual imersiva, com diferentes suportes físicos e interação própria para cada formato.

## Formatos de diário

Na criação de um diário, o usuário poderá escolher entre três texturas:

### Pedra
- Representação de uma placa ou bloco único de pedra.
- O conteúdo é apresentado em uma única superfície, sem paginação.
- Quando o texto ultrapassar o espaço disponível, a área de leitura poderá ter rolagem interna.
- Indicado para inscrições, decretos e registros permanentes.

### Papel
- Representação de um livro com páginas.
- Navegação entre páginas, com animação de virar página.
- Deve permitir avançar e voltar, preservando a sensação visual de um livro físico.
- Indicado para diários, relatos e anotações extensas.

### Papiro
- Representação de um pergaminho enrolado.
- Ao abrir, o papiro se desenrola verticalmente.
- O conteúdo acompanha a extensão do pergaminho e pode ser consultado com rolagem vertical.
- Ao fechar, o papiro volta a se enrolar.
- Indicado para cartas, profecias e documentos antigos.

## Autoria e permissões

Tanto o Mestre quanto os jogadores poderão criar diários.

- Jogadores podem criar e administrar seus próprios diários.
- O Mestre pode criar e administrar diários.
- O Mestre pode visualizar todos os diários, inclusive os privados dos jogadores.
- Por padrão, um diário de jogador é visível ao próprio criador e ao Mestre.
- O jogador poderá compartilhar seu diário com outros jogadores.
- Jogadores não podem visualizar diários privados de outros jogadores.
- O Mestre possui acesso administrativo a todos os diários.

## Organização e conteúdo

- Um usuário poderá possuir vários diários.
- Cada diário poderá conter várias páginas ou registros, conforme o formato escolhido.
- O diário terá título e conteúdo editável.
- A proposta prevê suporte a imagens, formatação de texto, listas, destaques, links internos e referências a personagens e lugares.
- O conteúdo deverá ser salvo e permanecer disponível entre sessões.

## Diretrizes de experiência

- Os três formatos devem ter identidade visual e comportamento próprios.
- O diário deve parecer um objeto físico do mundo de jogo, e não apenas uma janela genérica de texto.
- A interface deve ser intuitiva para jogadores e Mestre.
- O formato Papel deve priorizar uma animação convincente de virada de página.
- O formato Papiro deve apresentar uma animação de desenrolar e enrolar.
- O formato Pedra deve manter a aparência de um bloco único.

## Estado atual

Este documento registra a especificação inicial acordada para o módulo. Ainda não representa uma implementação funcional. Detalhes técnicos, editor de conteúdo, armazenamento, permissões no Foundry e animações serão definidos durante o desenvolvimento.
