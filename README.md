# Diário de Aventuras — Foundry VTT 14

Módulo para criação, leitura e organização de diários imersivos dentro do Foundry VTT.

## Instalação

No Foundry VTT, abra **Add-on Modules → Install Module** e use o Manifest URL:

```
https://raw.githubusercontent.com/Idryck/Modulo-para-meu-rpg/main/module.json
```

Depois instale e ative **Diário de Aventuras** no mundo.

## Funcionalidades implementadas (versão 0.1.0)

- Botão **Diários** na aba de Diários do Foundry.
- Biblioteca com os diários aos quais o usuário tem acesso.
- Criação de diários por Mestre e jogadores.
- Três formatos:
  - **Pedra:** bloco único com área de texto.
  - **Papel:** livro aberto com duas páginas simultâneas, navegação por pares e animação 3D de folha virando, com curvatura e sombras.
  - **Papiro:** pergaminho vertical com animação de desenrolar e enrolar.
- Diários armazenados como documentos JournalEntry e páginas JournalEntryPage do Foundry.
- Diário privado por padrão: o criador tem acesso de proprietário; o Mestre mantém acesso administrativo.
- Ação para compartilhar um diário com jogadores selecionados.
- Salvamento do conteúdo e criação de páginas adicionais no formato Papel.
- Jogadores sem permissão nativa para criar JournalEntry podem solicitar a criação ao Mestre por meio do socket do módulo.

## Uso

1. Ative o módulo no mundo.
2. Abra a aba **Diários** na barra lateral.
3. Clique em **Diários** para abrir a biblioteca.
4. Clique em **Novo diário**, informe o título e escolha Pedra, Papel ou Papiro.
5. Escreva e use **Salvar** para persistir o conteúdo.
6. No formato Papel, use as setas para navegar e **Nova página** para adicionar folhas.
7. Use o ícone de compartilhamento para conceder acesso de leitura a outros jogadores.

## Permissões

- O criador pode editar seu próprio diário.
- O Mestre pode visualizar e administrar todos os diários.
- Outros jogadores não veem diários privados.
- O criador pode conceder acesso de leitura a jogadores selecionados.

## Limitações conhecidas da versão inicial

Esta é uma primeira implementação funcional, ainda não uma versão final:
- O editor atual é baseado em texto simples; ferramentas de formatação rica, imagens e links internos ainda não foram implementados.
- O compartilhamento depende das permissões de propriedade do JournalEntry no Foundry e deve ser validado em uma mesa com usuários reais.
- A solicitação de criação por socket exige que o Mestre esteja conectado e com o módulo ativo.
- A animação de virada 3D é uma primeira implementação visual; o resultado deve ser validado no Foundry em diferentes navegadores e tamanhos de janela.
- Ainda é necessário testar o módulo em uma instalação real do Foundry VTT 14, incluindo usuários jogadores e permissões.

## Estrutura

- `module.json`: manifesto do módulo.
- `scripts/main.js`: lógica, documentos e aplicações.
- `templates/library.hbs`: biblioteca de diários.
- `templates/diary.hbs`: editor dos três formatos.
- `styles/diary.css`: estilos e animações.

## Compatibilidade

- Foundry Virtual Tabletop: versão 14.
- Versão do módulo: 0.2.0.
