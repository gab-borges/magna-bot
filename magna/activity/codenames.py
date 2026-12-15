"""Codenames: two teams, one board, simultaneous clues and silent interceptions.

Only each round's captains learn their team's targets. Clues stay sealed until
both captains confirm, and team marks never reach the other team or spectators.
"""
import asyncio
import math
import secrets
import unicodedata
from collections import Counter
from dataclasses import dataclass, field

TEAMS = ("red", "blue")
BOARD_SIZE = 16  # the default; the host picks one of BOARD_SIZES in the lobby
BOARD_SIZES = (12, 16, 20, 25)
TARGETS = 3
CLUSTER_DECOYS = 2
MIN_PLAYERS, MAX_PLAYERS = 4, 16
MAX_ROUNDS = 10
MAX_CLUE = 24
# Seconds for the captains' clues, the silent interception and the team discussion.
# Zero means untimed: each step advances when both teams finish (or host advances).
PACES = {
    "normal": dict(hint=45, intercept=15, guess=60),
    "relaxed": dict(hint=90, intercept=30, guess=120),
    "free": dict(hint=0, intercept=0, guess=0),
}
# After a pause, everyone gets at least this long to find their place again.
RESUME_SECONDS = 10
ACTIVE = ("hint", "intercept", "guess")

# Single words of up to 10 letters, kept on the server. Each match draws a new
# board without repeating words until the deck runs out.
WORDS = (
    # Casa e objetos
    "Espelho", "Vela", "Garfo", "Faca", "Colher", "Panela", "Chave", "Porta", "Janela",
    "Escada", "Cadeira", "Mesa", "Sofá", "Cama", "Cortina", "Lâmpada", "Relógio", "Tesoura",
    "Agulha", "Linha", "Botão", "Cinto", "Bolsa", "Mala", "Caixa", "Garrafa", "Copo", "Prato",
    "Xícara", "Balde", "Vassoura", "Esponja", "Sabão", "Toalha", "Pente", "Escova", "Perfume",
    "Anel", "Colar", "Coroa", "Chapéu", "Luva", "Bota", "Meia", "Gravata", "Óculos", "Máscara",
    "Capa", "Véu", "Leque", "Sino", "Apito", "Corda", "Corrente", "Cadeado", "Ímã", "Bússola",
    "Mapa", "Lupa", "Tapete", "Lençol", "Gaveta", "Armário", "Geladeira", "Fogão", "Chaveiro",
    "Cofre", "Moldura", "Almofada",
    # Tecnologia e papelaria
    "Câmera", "Rádio", "Tela", "Teclado", "Controle", "Pilha", "Bateria", "Cabo", "Tomada",
    "Antena", "Satélite", "Foguete", "Disco", "Fita", "Livro", "Caderno", "Lápis", "Caneta",
    "Borracha", "Régua", "Cola", "Envelope", "Carta", "Selo", "Bilhete", "Diário", "Jornal",
    "Quadro", "Estátua", "Vaso", "Tinta", "Pincel", "Senha", "Vírus", "Celular", "Robô",
    "Drone", "Planilha", "Servidor", "Boleto", "Pix", "Meme", "Emoji", "Mouse", "Fone", "Bug",
    "Print", "Algoritmo", "Impressora", "Vitrola",
    # Comida e bebida
    "Alho", "Bolo", "Pão", "Queijo", "Ovo", "Leite", "Café", "Chá", "Mel", "Açúcar", "Sal",
    "Pimenta", "Limão", "Laranja", "Maçã", "Banana", "Uva", "Manga", "Coco", "Abacaxi",
    "Morango", "Cereja", "Melancia", "Milho", "Arroz", "Feijão", "Batata", "Cebola", "Tomate",
    "Cenoura", "Abóbora", "Pipoca", "Pizza", "Sopa", "Sorvete", "Chocolate", "Pudim",
    "Biscoito", "Bala", "Chiclete", "Pastel", "Coxinha", "Churrasco", "Vinho", "Cerveja",
    "Cachaça", "Suco", "Gelo", "Farofa", "Brigadeiro", "Linguiça", "Açaí", "Paçoca", "Pamonha",
    "Tapioca", "Rapadura", "Feijoada", "Pinhão", "Mate", "Torta", "Molho", "Massa", "Doce",
    "Pera", "Macarrão", "Lasanha", "Pastilha", "Caipirinha", "Quentão", "Pirulito",
    "Hambúrguer", "Ketchup",
    # Natureza
    "Praia", "Lua", "Sol", "Estrela", "Cometa", "Planeta", "Nuvem", "Chuva", "Neve", "Raio",
    "Trovão", "Vento", "Fogo", "Terra", "Mar", "Rio", "Lago", "Ilha", "Montanha", "Vulcão",
    "Deserto", "Floresta", "Selva", "Caverna", "Cachoeira", "Onda", "Areia", "Pedra", "Ouro",
    "Prata", "Diamante", "Cristal", "Ferro", "Carvão", "Petróleo", "Rosa", "Girassol", "Cacto",
    "Árvore", "Folha", "Raiz", "Semente", "Flor", "Grama", "Bambu", "Coqueiro", "Sombra",
    "Eclipse", "Furacão", "Terremoto", "Neblina", "Lama", "Fumaça", "Orvalho", "Arco",
    # Bichos e criaturas
    "Morcego", "Gato", "Cachorro", "Cavalo", "Vaca", "Porco", "Galo", "Galinha", "Pato",
    "Peixe", "Tubarão", "Baleia", "Polvo", "Caranguejo", "Tartaruga", "Cobra", "Jacaré", "Sapo",
    "Leão", "Tigre", "Urso", "Lobo", "Raposa", "Coelho", "Rato", "Macaco", "Elefante", "Girafa",
    "Zebra", "Camelo", "Pinguim", "Coruja", "Águia", "Papagaio", "Pombo", "Abelha", "Formiga",
    "Aranha", "Mosquito", "Borboleta", "Barata", "Minhoca", "Lagosta", "Camarão", "Dragão",
    "Unicórnio", "Sereia", "Fênix", "Dinossauro", "Lhama", "Preguiça", "Boto", "Capivara",
    "Tucano", "Piranha", "Lagartixa", "Ovelha", "Bode", "Burro", "Canguru", "Gorila", "Panda",
    "Flamingo", "Golfinho", "Pavão", "Cisne", "Esquilo",
    # Lugares
    "Banco", "Cartório", "Igreja", "Hospital", "Escola", "Prisão", "Castelo", "Palácio",
    "Farol", "Ponte", "Torre", "Estádio", "Cinema", "Teatro", "Circo", "Museu", "Biblioteca",
    "Mercado", "Feira", "Padaria", "Farmácia", "Hotel", "Aeroporto", "Porto", "Estação",
    "Fábrica", "Fazenda", "Cemitério", "Academia", "Boate", "Bar", "Shopping", "Garagem",
    "Cozinha", "Banheiro", "Sótão", "Porão", "Quintal", "Jardim", "Piscina", "Elevador",
    "Túnel", "Labirinto", "Pirâmide", "Orelhão", "Delegacia", "Rodoviária", "Palco", "Trono",
    "Zoológico", "Aquário", "Oficina", "Iglu", "Cassino", "Sauna", "Varanda", "Calçada",
    "Esquina", "Rodízio",
    # Pessoas e personagens
    "Rei", "Rainha", "Príncipe", "Bruxa", "Fada", "Vampiro", "Zumbi", "Fantasma", "Múmia",
    "Pirata", "Ninja", "Espião", "Detetive", "Ladrão", "Policial", "Juiz", "Médico", "Palhaço",
    "Mágico", "Astronauta", "Soldado", "Caubói", "Padre", "Freira", "Noiva", "Bebê", "Avó",
    "Chefe", "Gênio", "Herói", "Monstro", "Gigante", "Anão", "Cavaleiro", "Faraó", "Saci",
    "Curupira", "Iara", "Cuca", "Cupido", "Professor", "Bombeiro", "Carteiro", "Goleiro",
    "Árbitro", "Estagiário", "Síndico", "Vizinho", "Sogra", "Cunhado", "Viking", "Samurai",
    "Gladiador", "Xerife", "Hippie", "Coach", "Influencer", "Narrador", "Garçom", "Dentista",
    # Acontecimentos e sentimentos
    "Aliança", "Divórcio", "Festa", "Natal", "Carnaval", "Páscoa", "Férias", "Viagem", "Guerra",
    "Paz", "Sorte", "Azar", "Sonho", "Pesadelo", "Segredo", "Mentira", "Promessa", "Dívida",
    "Herança", "Multa", "Prova", "Greve", "Eleição", "Golpe", "Crise", "Fofoca", "Ressaca",
    "Saudade", "Ciúme", "Velório", "Mudança", "Formatura", "Réveillon", "Feriado", "Plantão",
    "Reunião", "Prazo", "Desafio", "Milagre", "Maldição", "Feitiço", "Profecia", "Destino",
    "Tesouro", "Enigma", "Ritual", "Vingança", "Batizado", "Assalto", "Resgate", "Fuga",
    "Apocalipse", "Sequestro", "Spoiler", "Vexame", "Crush", "Recalque",
    # Jogos, esportes e música
    "Bola", "Gol", "Rede", "Dado", "Xadrez", "Dama", "Peão", "Bispo", "Baralho", "Coringa",
    "Truco", "Bingo", "Pipa", "Pião", "Boneca", "Balão", "Skate", "Bicicleta", "Patins",
    "Raquete", "Medalha", "Troféu", "Ringue", "Tênis", "Surfe", "Karatê", "Corrida", "Maratona",
    "Futebol", "Vôlei", "Sinuca", "Boliche", "Dardo", "Videogame", "Capoeira", "Samba",
    "Pagode", "Forró", "Frevo", "Funk", "Novela", "Karaokê", "Ioiô", "Mímica", "Gangorra",
    "Tobogã", "Fliperama",
    # Transporte e viagem
    "Carro", "Ônibus", "Trem", "Metrô", "Avião", "Navio", "Barco", "Canoa", "Submarino", "Moto",
    "Táxi", "Ambulância", "Trator", "Caminhão", "Carroça", "Balsa", "Âncora", "Remo", "Pneu",
    "Volante", "Freio", "Motor", "Gasolina", "Pedágio", "Radar", "Semáforo", "Patinete",
    "Mochila", "Passaporte", "Bagagem", "Paraquedas", "Bonde", "Jangada", "Zepelim", "Garupa",
    "Buzina", "Retrovisor",
    # Corpo
    "Olho", "Boca", "Dente", "Língua", "Nariz", "Orelha", "Mão", "Dedo", "Unha", "Joelho",
    "Coração", "Cérebro", "Osso", "Sangue", "Cabelo", "Barba", "Bigode", "Umbigo", "Esqueleto",
    "Caveira", "Pulso", "Costela", "Cotovelo", "Bochecha", "Tatuagem", "Ruga",
    # Palavras com mais de um sentido
    "Pena", "Planta", "Ponto", "Pasta", "Serra", "Vale", "Cravo", "Nota", "Copa", "Corte",
    "Fonte", "Jogo", "Papel", "Quadra", "Teia", "Bomba", "Canal", "Cadeia", "Fio", "Faixa",
    "Grade", "Lente", "Marca", "Conta", "Crédito", "Cruz", "Escudo", "Espada", "Fila", "Filme",
    "Forno", "Gancho", "Garra", "Globo", "Guia", "Laço", "Lata", "Lixo", "Martelo", "Moeda",
    "Mola", "Ninho", "Palma", "Pedal", "Pista", "Placa", "Prego", "Roda", "Rolha", "Saco",
    "Sapato", "Seda", "Sinal", "Tambor", "Tampa", "Trilho", "Tubo", "Urna", "Vidro", "Varal",
    "Viola", "Cartão", "Código", "Casca", "Mira", "Lança", "Bico", "Bloco", "Clube", "Gema",
    "Gás", "Óleo", "Polo", "Peça", "Capital", "Agenda", "Cartaz", "Lixa", "Molde", "Pulga",
    "Tranca", "Farda", "Fase", "Mesada", "Cela", "Caixão",
)

# Thematic clusters built strictly from WORDS. Each round draws 3 targets plus
# 2 tempting decoys per team from two distinct low-overlap clusters, then fills
# the remaining board cards from the full deck. This keeps every 3-target trio
# genuinely linkable with one creative clue while giving both debate and
# interception rich red herrings.
CLUSTERS = (
    # Casamento e cerimonia
    ("Aliança", "Bolo", "Cartório", "Noiva", "Véu", "Anel", "Festa", "Igreja",
     "Padre", "Divórcio", "Rosa", "Vela", "Vinho", "Promessa", "Sino", "Laço"),
    # Terror, vampiro e sobrenatural
    ("Alho", "Espelho", "Caixão", "Morcego", "Capa", "Sangue", "Vampiro",
     "Cemitério", "Lua", "Sombra", "Pesadelo", "Fantasma", "Zumbi", "Caveira",
     "Velório", "Maldição", "Esqueleto", "Monstro"),
    # Praia e verao
    ("Praia", "Sol", "Mar", "Onda", "Areia", "Coco", "Coqueiro", "Surfe",
     "Caranguejo", "Barco", "Férias", "Sorvete", "Piscina", "Toalha", "Óculos",
     "Ilha", "Jangada", "Flamingo"),
    # Pirata e alto-mar
    ("Pirata", "Navio", "Âncora", "Tesouro", "Mapa", "Ilha", "Bússola",
     "Papagaio", "Espada", "Gancho", "Tubarão", "Ouro", "Moeda", "Farol",
     "Porto", "Submarino", "Baleia", "Polvo"),
    # Cozinha e cafe da manha
    ("Garfo", "Faca", "Colher", "Panela", "Prato", "Copo", "Xícara", "Fogão",
     "Geladeira", "Cozinha", "Forno", "Café", "Chá", "Pão", "Queijo", "Ovo",
     "Leite", "Padaria", "Tampa"),
    # Churrasco e boteco
    ("Churrasco", "Cerveja", "Linguiça", "Farofa", "Carvão", "Fogo", "Sal",
     "Cachaça", "Caipirinha", "Pastel", "Coxinha", "Bar", "Garçom", "Ressaca",
     "Truco", "Samba", "Pagode", "Sinuca", "Gelo", "Limão"),
    # Festa junina
    ("Milho", "Pamonha", "Paçoca", "Quentão", "Pipoca", "Forró", "Balão",
     "Festa", "Chapéu", "Rapadura", "Pinhão", "Fogo", "Fazenda", "Cachaça",
     "Viola", "Bolo"),
    # Folclore e brasilidade
    ("Saci", "Curupira", "Iara", "Cuca", "Boto", "Capivara", "Tucano",
     "Piranha", "Carnaval", "Samba", "Frevo", "Capoeira", "Feijoada",
     "Caipirinha", "Açaí", "Farofa", "Futebol", "Praia"),
    # Crime, misterio e espionagem
    ("Detetive", "Lupa", "Policial", "Delegacia", "Prisão", "Cela", "Ladrão",
     "Assalto", "Fuga", "Cofre", "Segredo", "Mentira", "Sequestro", "Golpe",
     "Espião", "Pista", "Código", "Senha", "Cadeado", "Grade", "Juiz"),
    # Realeza e fantasia medieval
    ("Rei", "Rainha", "Príncipe", "Coroa", "Trono", "Castelo", "Palácio",
     "Cavaleiro", "Espada", "Escudo", "Dragão", "Torre", "Feitiço", "Bruxa",
     "Fada", "Gladiador", "Viking", "Lança", "Arco", "Unicórnio"),
    # Espaco e ficcao cientifica
    ("Lua", "Sol", "Estrela", "Cometa", "Planeta", "Foguete", "Satélite",
     "Astronauta", "Eclipse", "Robô", "Drone", "Antena", "Sinal", "Raio",
     "Globo", "Tela"),
    # Escritorio, boletos e trabalho
    ("Boleto", "Pix", "Planilha", "Reunião", "Prazo", "Chefe", "Estagiário",
     "Café", "Caneta", "Agenda", "Pasta", "Impressora", "Crise", "Dívida",
     "Conta", "Crédito", "Banco", "Multa", "Cartão", "Greve", "Plantão"),
    # Internet e tecnologia
    ("Celular", "Senha", "Vírus", "Bug", "Meme", "Emoji", "Print",
     "Algoritmo", "Servidor", "Mouse", "Teclado", "Tela", "Fone", "Cabo",
     "Pilha", "Bateria", "Influencer", "Spoiler", "Câmera", "Videogame",
     "Controle", "Tomada"),
    # Escola e estudos
    ("Escola", "Professor", "Prova", "Livro", "Caderno", "Lápis", "Caneta",
     "Borracha", "Régua", "Cola", "Biblioteca", "Formatura", "Quadro", "Nota",
     "Mochila", "Diário", "Mapa", "Globo", "Papel", "Mesa"),
    # Futebol e esportes
    ("Bola", "Gol", "Rede", "Goleiro", "Árbitro", "Estádio", "Futebol",
     "Apito", "Cartão", "Troféu", "Medalha", "Corrida", "Maratona", "Quadra",
     "Vôlei", "Tênis", "Raquete", "Ringue", "Karatê", "Capoeira", "Academia",
     "Clube"),
    # Jogos, cartas e cassino
    ("Dado", "Xadrez", "Dama", "Peão", "Bispo", "Baralho", "Coringa", "Truco",
     "Bingo", "Cassino", "Sorte", "Azar", "Moeda", "Jogo", "Peça", "Fliperama",
     "Videogame", "Dardo", "Boliche", "Sinuca"),
    # Circo, parque e infancia
    ("Circo", "Palhaço", "Mágico", "Balão", "Pipoca", "Pirulito", "Bala",
     "Chiclete", "Pipa", "Pião", "Boneca", "Ioiô", "Gangorra", "Tobogã",
     "Patins", "Skate", "Bicicleta", "Bebê", "Sorvete", "Mímica"),
    # Familia, vizinhanca e fofoca
    ("Sogra", "Cunhado", "Avó", "Vizinho", "Síndico", "Fofoca", "Ciúme",
     "Vexame", "Crush", "Recalque", "Herança", "Divórcio", "Saudade",
     "Mentira", "Segredo", "Promessa", "Novela", "Mesada", "Batizado",
     "Mudança"),
    # Hospital, saude e corpo humano
    ("Hospital", "Médico", "Dentista", "Farmácia", "Ambulância", "Plantão",
     "Sangue", "Coração", "Cérebro", "Osso", "Dente", "Olho", "Boca", "Língua",
     "Mão", "Joelho", "Pulso", "Esqueleto", "Vírus", "Agulha", "Pastilha",
     "Costela"),
    # Viagem, ferias e turismo
    ("Avião", "Aeroporto", "Passaporte", "Mala", "Bagagem", "Hotel", "Férias",
     "Viagem", "Mapa", "Bússola", "Ônibus", "Rodoviária", "Trem", "Metrô",
     "Estação", "Táxi", "Pedágio", "Balsa", "Porto", "Feriado", "Guia",
     "Câmera"),
    # Transito, carros e mecanica
    ("Carro", "Moto", "Caminhão", "Ônibus", "Pneu", "Volante", "Freio",
     "Motor", "Gasolina", "Buzina", "Retrovisor", "Semáforo", "Radar", "Multa",
     "Pedágio", "Oficina", "Garagem", "Óleo", "Placa", "Pista", "Túnel",
     "Ponte", "Garupa"),
    # Selva, floresta e safari
    ("Selva", "Floresta", "Leão", "Tigre", "Elefante", "Girafa", "Zebra",
     "Macaco", "Gorila", "Cobra", "Jacaré", "Aranha", "Árvore", "Folha",
     "Raiz", "Cachoeira", "Rio", "Tucano", "Papagaio", "Piranha", "Preguiça",
     "Canguru", "Urso", "Lobo", "Raposa", "Panda"),
    # Fazenda e animais domesticos
    ("Fazenda", "Cavalo", "Vaca", "Porco", "Galo", "Galinha", "Pato", "Ovelha",
     "Bode", "Burro", "Cachorro", "Gato", "Ovo", "Leite", "Queijo", "Milho",
     "Trator", "Carroça", "Abelha", "Mel", "Formiga", "Minhoca", "Ninho",
     "Lhama"),
    # Fundo do mar e navegacao
    ("Mar", "Peixe", "Tubarão", "Baleia", "Polvo", "Golfinho", "Caranguejo",
     "Tartaruga", "Lagosta", "Camarão", "Sereia", "Aquário", "Submarino",
     "Navio", "Barco", "Canoa", "Jangada", "Remo", "Âncora", "Farol", "Onda",
     "Boto", "Rede"),
    # Doces e sobremesas
    ("Bolo", "Chocolate", "Brigadeiro", "Sorvete", "Pudim", "Torta",
     "Biscoito", "Doce", "Açúcar", "Mel", "Bala", "Pirulito", "Chiclete",
     "Paçoca", "Rapadura", "Morango", "Cereja", "Açaí", "Leite"),
    # Frutas, feira e horta
    ("Limão", "Laranja", "Maçã", "Banana", "Uva", "Manga", "Coco", "Abacaxi",
     "Morango", "Cereja", "Melancia", "Pera", "Suco", "Tomate", "Cenoura",
     "Batata", "Cebola", "Alho", "Abóbora", "Pimenta", "Semente", "Feira",
     "Mercado", "Casca"),
    # Almoco, lanche e restaurante
    ("Arroz", "Feijão", "Feijoada", "Batata", "Macarrão", "Lasanha", "Pizza",
     "Hambúrguer", "Ketchup", "Molho", "Massa", "Sopa", "Sal", "Pimenta",
     "Pastel", "Coxinha", "Tapioca", "Pão", "Queijo", "Rodízio", "Prato",
     "Garçom", "Cozinha"),
    # Tempestade e forcas da natureza
    ("Chuva", "Nuvem", "Raio", "Trovão", "Vento", "Furacão", "Neblina",
     "Orvalho", "Terremoto", "Vulcão", "Fumaça", "Lama", "Fogo", "Arco",
     "Deserto", "Montanha", "Caverna"),
    # Frio e inverno
    ("Neve", "Gelo", "Iglu", "Pinguim", "Urso", "Montanha", "Luva", "Bota",
     "Meia", "Sopa", "Chá", "Café", "Natal", "Vento", "Neblina", "Quentão"),
    # Joias, luxo e riqueza
    ("Ouro", "Prata", "Diamante", "Cristal", "Anel", "Colar", "Coroa",
     "Aliança", "Tesouro", "Cofre", "Banco", "Moeda", "Herança", "Palácio",
     "Cartão", "Crédito", "Seda", "Perfume", "Moldura", "Gema"),
    # Moda, roupas e beleza
    ("Chapéu", "Luva", "Bota", "Meia", "Gravata", "Cinto", "Bolsa", "Sapato",
     "Óculos", "Máscara", "Capa", "Véu", "Pente", "Escova", "Perfume",
     "Espelho", "Cabelo", "Barba", "Bigode", "Unha", "Tatuagem", "Ruga",
     "Seda", "Botão", "Agulha", "Linha", "Tesoura"),
    # Casa, moveis e limpeza
    ("Vassoura", "Balde", "Esponja", "Sabão", "Toalha", "Varal", "Lixo",
     "Banheiro", "Tapete", "Cortina", "Lençol", "Cama", "Sofá", "Almofada",
     "Mesa", "Cadeira", "Armário", "Gaveta", "Porta", "Janela", "Escada",
     "Quintal", "Varanda", "Sótão", "Porão", "Chave"),
    # Cinema, teatro e artes visuais
    ("Teatro", "Cinema", "Museu", "Palco", "Quadro", "Estátua", "Tinta",
     "Pincel", "Moldura", "Filme", "Novela", "Cartaz", "Máscara", "Narrador",
     "Câmera", "Lente", "Spoiler", "Cortina"),
    # Musica, baile e som
    ("Samba", "Pagode", "Forró", "Frevo", "Funk", "Karaokê", "Viola",
     "Tambor", "Vitrola", "Disco", "Fita", "Palco", "Boate", "Carnaval",
     "Fone", "Rádio", "Nota", "Bloco"),
    # Magia, mitologia e misticismo
    ("Bruxa", "Fada", "Feitiço", "Maldição", "Profecia", "Ritual", "Milagre",
     "Destino", "Gênio", "Dragão", "Unicórnio", "Fênix", "Sereia", "Monstro",
     "Gigante", "Anão", "Múmia", "Faraó", "Pirâmide", "Labirinto", "Vassoura",
     "Cristal", "Vela", "Enigma", "Mágico"),
    # Guerra, aventura e acao
    ("Guerra", "Soldado", "Farda", "Bomba", "Bala", "Mira", "Escudo", "Espada",
     "Lança", "Arco", "Cavaleiro", "Ninja", "Samurai", "Viking", "Gladiador",
     "Caubói", "Xerife", "Herói", "Resgate", "Vingança", "Fuga", "Paraquedas",
     "Paz", "Apocalipse"),
    # Datas comemorativas e feriados
    ("Natal", "Carnaval", "Páscoa", "Réveillon", "Feriado", "Festa", "Férias",
     "Formatura", "Batizado", "Bolo", "Vinho", "Balão", "Chocolate",
     "Sino", "Vela", "Samba", "Bloco", "Máscara"),
    # Correio, jornal e comunicacao
    ("Carta", "Envelope", "Selo", "Carteiro", "Bilhete", "Jornal", "Diário",
     "Rádio", "Orelhão", "Antena", "Sinal", "Fofoca", "Spoiler", "Cartaz",
     "Print", "Código", "Livro", "Papel", "Caneta", "Tinta", "Cola"),
    # Cidade, rua e comercio
    ("Calçada", "Esquina", "Semáforo", "Ônibus", "Metrô", "Táxi", "Orelhão",
     "Padaria", "Farmácia", "Mercado", "Feira", "Shopping", "Bar", "Boate",
     "Banco", "Igreja", "Escola", "Hospital", "Delegacia", "Elevador",
     "Garagem", "Ponte", "Túnel", "Torre", "Bonde", "Patinete"),
    # Obra, ferramentas e industria
    ("Martelo", "Prego", "Serra", "Corda", "Corrente", "Cadeado", "Chave",
     "Ferro", "Pedra", "Lixa", "Tinta", "Pincel", "Escada", "Fio", "Cabo",
     "Tomada", "Lâmpada", "Tubo", "Mola", "Roda", "Pedal", "Tranca", "Grade",
     "Fábrica", "Oficina", "Ímã"),
    # Noite, sono e misterio
    ("Lua", "Estrela", "Eclipse", "Sombra", "Sonho", "Pesadelo", "Coruja",
     "Morcego", "Lobo", "Gato", "Fantasma", "Vampiro", "Cemitério", "Vela",
     "Neblina", "Caverna", "Sótão", "Porão", "Relógio", "Segredo", "Enigma",
     "Cama", "Lençol", "Almofada"),
    # Jardim, flores e botanica
    ("Jardim", "Quintal", "Flor", "Rosa", "Girassol", "Cravo", "Cacto",
     "Árvore", "Folha", "Raiz", "Semente", "Grama", "Bambu", "Coqueiro",
     "Planta", "Vaso", "Abelha", "Borboleta", "Formiga", "Minhoca", "Ninho",
     "Orvalho", "Terra"),
    # Aves e passaros
    ("Pombo", "Papagaio", "Tucano", "Coruja", "Águia", "Flamingo", "Pavão",
     "Cisne", "Pinguim", "Pato", "Galo", "Galinha", "Ninho", "Bico", "Pena",
     "Ovo"),
    # Insetos e bichos de jardim
    ("Abelha", "Formiga", "Aranha", "Mosquito", "Borboleta", "Barata", "Pulga",
     "Minhoca", "Teia", "Mel", "Sapo", "Lagartixa", "Jardim", "Flor", "Folha",
     "Planta"),
    # Politica, justica e sociedade
    ("Eleição", "Urna", "Juiz", "Policial", "Delegacia", "Prisão", "Cadeia",
     "Greve", "Crise", "Golpe", "Capital", "Banco", "Multa",
     "Dívida", "Cartório", "Jornal", "Fila", "Farda", "Ladrão", "Mentira",
     "Promessa"),
    # Acampamento, trilha e aventura ao ar livre
    ("Mochila", "Bússola", "Mapa", "Corda", "Fogo", "Carvão", "Fumaça",
     "Floresta", "Montanha", "Caverna", "Rio", "Lago", "Cachoeira", "Canoa",
     "Remo", "Estrela", "Lua", "Sapo", "Cobra", "Mosquito", "Esquilo", "Urso",
     "Bota", "Vela"),
)


def _fold(text):
    """Compare words regardless of case, accents, hyphens and apostrophes."""
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum())


def _forms(key):
    """Basic Portuguese singular/plural surface forms for clue validation."""
    forms = {key, key + "s", key + "es"}
    if len(key) > 3 and key.endswith("ao"):
        forms.update((key[:-2] + "oes", key[:-2] + "aes", key[:-2] + "aos"))
    if len(key) > 2 and key.endswith("m"):
        forms.add(key[:-1] + "ns")
    if len(key) > 3 and key.endswith(("al", "el", "ol", "ul")):
        forms.add(key[:-1] + "is")
    return forms


def _same(a, b):
    return bool(_forms(a) & _forms(b))


def _clue(raw, board):
    text = raw.strip() if isinstance(raw, str) else ""
    if not text:
        raise ValueError("Escreva uma pista.")
    if len(text) > MAX_CLUE:
        raise ValueError(f"Use uma pista de até {MAX_CLUE} caracteres.")
    if any(c.isspace() for c in text):
        raise ValueError("A pista precisa ser uma palavra só.")
    key = _fold(text)
    if not key or not all(c.isalnum() or c in "-'’." for c in text):
        raise ValueError("Use só letras, números e hífen na pista.")
    for word in board:
        if _same(key, _fold(word)):
            raise ValueError(f"{word.upper()} está no tabuleiro. Escolha outra pista.")
    return text


@dataclass
class Side:
    captain: str
    speaker: str  # the investigator who registers the team's choices
    members: list  # everyone playing for the team this round, captain included
    targets: list
    clue: str | None = None
    count: int | None = None  # how many words the clue is for; None without a clue
    sent: bool = False
    intercept: int | None = None
    locked: bool = False
    picks: list = field(default_factory=list)
    confirmed: bool = False
    suggestions: dict = field(default_factory=dict)  # uid -> board indices

    def public(self, phase):
        data = dict(captain=self.captain, speaker=self.speaker, members=list(self.members),
                    sent=self.sent, locked=self.locked, confirmed=self.confirmed)
        if phase != "hint":
            data["clue"] = self.clue
            data["count"] = self.count
        return data

    @property
    def limit(self):
        """How many words the team may pick: the captain's number, or all targets without a clue."""
        return self.count or TARGETS


class Codenames:
    def __init__(self):
        self.rounds = 5
        self.pace = "normal"
        self.size = BOARD_SIZE
        self.black_card = True  # one card per board knocks out the team that marks it
        self.teams = {}  # uid -> team, kept across rounds and rematches
        self.pending = {}  # team changes that take effect in the next round
        self.deck = []
        self._cluster_bag = []
        self._seen_words = set()
        self._timer = None
        self.reset()

    def reset(self):
        self._cancel()
        self.teams.update(self.pending)
        self.pending = {}
        self.board = []
        self.black = None  # board index of the black card this round
        self.eliminated = []  # teams that marked the black card, which ends the match
        self.sides = {}
        self.result = None
        self.history = []
        self.score = {team: dict(guesses=0, intercepts=0) for team in TEAMS}
        self.captained = Counter()
        self.spoke = Counter()
        self.tiebreak = False
        self.paused = False
        self.left = 0.0
        self.token = ""

    def total(self, team):
        return sum(self.score[team].values())

    def winner(self):
        if len(self.eliminated) == 1:
            return TEAMS[1 - TEAMS.index(self.eliminated[0])]
        red, blue = (self.total(team) for team in TEAMS)
        return None if red == blue else "red" if red > blue else "blue"

    def _index(self, value):
        return type(value) is int and 0 <= value < len(self.board)

    def side_of(self, uid):
        for team, side in self.sides.items():
            if uid in side.members:
                return team, side
        return None, None

    @staticmethod
    def _online(room, uid):
        player = room.players.get(uid)
        return bool(player and player.online)

    def _present(self, room, side):
        return sum(self._online(room, uid) for uid in side.members)

    def short(self, room):
        return [team for team, side in self.sides.items() if self._present(room, side) < 2]

    def handle(self, room, uid, command):
        action = command.get("type")
        host = uid == room.host
        phase = room.phase
        if action == "team":
            self._choose(room, uid, command.get("team"))
        elif action == "codenamesSettings" and host and phase == "lobby":
            rounds, pace = command.get("rounds"), command.get("pace")
            size, black = command.get("size", self.size), command.get("black", self.black_card)
            if type(rounds) is not int or not 1 <= rounds <= MAX_ROUNDS or pace not in PACES:
                raise ValueError(f"Escolha de 1 a {MAX_ROUNDS} rodadas e um ritmo.")
            if type(size) is not int or size not in BOARD_SIZES:
                raise ValueError("Escolha um tamanho de tabuleiro.")
            if type(black) is not bool:
                raise ValueError("Escolha se a carta preta entra no jogo.")
            self.rounds, self.pace, self.size, self.black_card = rounds, pace, size, black
        elif action == "shuffleTeams" and host and phase == "lobby":
            online = [p.id for p in room.players.values() if p.online]
            secrets.SystemRandom().shuffle(online)
            first = secrets.randbelow(2)
            for i, member in enumerate(online):
                self.teams[member] = TEAMS[(i + first) % 2]
            self.pending = {}
        elif action == "start" and host and phase == "lobby":
            self._start(room)
        elif action == "stop" and host and phase != "lobby":
            room._lobby()
        elif action == "rematch" and host and phase == "final":
            room._lobby()
        elif phase not in ACTIVE + ("reveal",) or command.get("roundId") != self.token:
            raise ValueError("Essa ação não vale para a rodada atual.")
        elif action == "next" and host and phase == "reveal":
            self._next(room)
        elif action == "advance" and host and phase in ACTIVE and self.pace == "free":
            if self.paused:
                raise ValueError("Partida pausada até os dois times terem 2 pessoas conectadas.")
            self._advance(room)
        elif self.paused:
            raise ValueError("Partida pausada até os dois times terem 2 pessoas conectadas.")
        else:
            self._play(room, uid, action, command)

    def _choose(self, room, uid, team):
        if team not in TEAMS:
            raise ValueError("Escolha o time Vermelho ou o Azul.")
        if room.phase not in ACTIVE:
            self.teams[uid] = team
            self.pending.pop(uid, None)
            return
        current, side = self.side_of(uid)
        if self.paused and team in self.short(room) and current != team:
            # Filling a short team is the only change that takes effect mid-round.
            if side:
                if uid == side.captain or self._present(room, side) < 3:
                    raise ValueError("Seu time ficaria sem gente suficiente.")
                side.members.remove(uid)
                side.suggestions.pop(uid, None)
                if side.speaker == uid:
                    self._seat_speaker(room, side, force=True)
            self.teams[uid] = team
            self.pending.pop(uid, None)
            self.sides[team].members.append(uid)
            self.update(room)
        elif team == self.teams.get(uid):
            self.pending.pop(uid, None)
        else:
            self.pending[uid] = team

    def _start(self, room):
        online = sum(p.online for p in room.players.values())
        if not MIN_PLAYERS <= online <= MAX_PLAYERS:
            raise ValueError(f"Codenames precisa de {MIN_PLAYERS} a {MAX_PLAYERS} jogadores conectados.")
        self.reset()
        room.round = 0
        self._deal(room)

    def _draw_cluster_pair(self, rng):
        if len(self._cluster_bag) < 2:
            self._cluster_bag = list(range(len(CLUSTERS)))
            rng.shuffle(self._cluster_bag)
        first_idx = self._cluster_bag.pop()
        first = CLUSTERS[first_idx]
        first_set = set(first)
        # Prefer a second cluster with low overlap so both teams' themes stay distinct.
        best_pos = None
        best_overlap = 999
        for pos in range(len(self._cluster_bag) - 1, -1, -1):
            candidate = CLUSTERS[self._cluster_bag[pos]]
            overlap = len(first_set.intersection(candidate))
            if overlap <= 2:
                best_pos = pos
                break
            if overlap < best_overlap:
                best_overlap = overlap
                best_pos = pos
        second_idx = self._cluster_bag.pop(best_pos)
        return first, CLUSTERS[second_idx]

    def _sample_cluster_words(self, rng, cluster, count, exclude):
        fresh = [w for w in cluster if w not in exclude and w not in self._seen_words]
        if len(fresh) >= count:
            return rng.sample(fresh, count)
        chosen = list(fresh)
        fallback = [w for w in cluster if w not in exclude and w not in chosen]
        rng.shuffle(fallback)
        chosen.extend(fallback[:count - len(chosen)])
        return chosen

    def _draw_neutral_words(self, rng, count, exclude, avoid):
        picked = []
        for skip_avoid in (True, False):
            attempts = 0
            while len(picked) < count and attempts < len(WORDS) * 2:
                if not self.deck:
                    self.deck = list(WORDS)
                    rng.shuffle(self.deck)
                word = self.deck.pop()
                attempts += 1
                if word in exclude or word in picked:
                    continue
                if skip_avoid and (word in avoid or word in self._seen_words):
                    continue
                picked.append(word)
        return picked

    def _build_board(self, rng):
        """Build a board seeded from two distinct themes plus neutral cards."""
        if len(WORDS) - len(self._seen_words) < 64:
            self._seen_words.clear()
        per_team = TARGETS + CLUSTER_DECOYS
        red_cluster, blue_cluster = self._draw_cluster_pair(rng)
        red_pool = self._sample_cluster_words(rng, red_cluster, per_team, set())
        red_targets_words = red_pool[:TARGETS]
        taken = set(red_pool)
        blue_pool = self._sample_cluster_words(rng, blue_cluster, per_team, taken)
        blue_targets_words = blue_pool[:TARGETS]
        taken.update(blue_pool)
        avoid = set(red_cluster) | set(blue_cluster)
        neutrals = self._draw_neutral_words(rng, self.size - len(taken), taken, avoid)
        board = list(red_pool) + list(blue_pool) + neutrals
        rng.shuffle(board)
        self._seen_words.update(board)
        targets = {
            "red": sorted(board.index(w) for w in red_targets_words),
            "blue": sorted(board.index(w) for w in blue_targets_words),
        }
        # Any card that is nobody's target may be the black one, a tempting decoy included.
        others = [i for i in range(len(board)) if i not in targets["red"] + targets["blue"]]
        black = rng.choice(others) if self.black_card else None
        return board, targets, black

    def _deal(self, room):
        rng = secrets.SystemRandom()
        online = [p.id for p in room.players.values() if p.online]
        self.teams.update(self.pending)
        self.pending = {}
        members = {team: [uid for uid in online if self.teams.get(uid) == team] for team in TEAMS}
        for uid in online:
            if uid not in self.teams:
                team = min(TEAMS, key=lambda t: (len(members[t]), rng.random()))
                self.teams[uid] = team
                members[team].append(uid)
        if any(len(people) < 2 for people in members.values()):
            raise ValueError("Cada time precisa de pelo menos 2 pessoas conectadas.")
        self.board, team_targets, self.black = self._build_board(rng)
        previous, self.sides = self.sides, {}
        for team in TEAMS:
            people = members[team]
            last = previous.get(team)
            # Fewest turns first, then anyone but last round's holder, then chance.
            captain = min(people, key=lambda uid: (
                self.captained[uid], bool(last and uid == last.captain), rng.random()))
            speaker = min((uid for uid in people if uid != captain), key=lambda uid: (
                self.spoke[uid], bool(last and uid == last.speaker), rng.random()))
            self.captained[captain] += 1
            self.spoke[speaker] += 1
            self.sides[team] = Side(captain, speaker, people, team_targets[team])
        self.result = None
        self.token = secrets.token_urlsafe(16)
        room.round += 1
        self._enter(room, "hint")

    def _play(self, room, uid, action, command):
        team, side = self.side_of(uid)
        if not side:
            raise ValueError("Você assiste esta rodada e entra num time na próxima.")
        phase = room.phase
        index = command.get("index")
        if action == "clue" and phase == "hint":
            if uid != side.captain:
                raise ValueError("Só o capitão envia a pista.")
            if side.sent:
                raise ValueError("Sua pista já foi enviada.")
            count = command.get("count", TARGETS)
            if type(count) is not int or not 1 <= count <= TARGETS:
                raise ValueError(f"Diga para quantas palavras é a pista, de 1 a {TARGETS}.")
            side.clue = _clue(command.get("clue"), self.board)
            side.count = count
            side.sent = True
            if all(s.sent for s in self.sides.values()):
                self._advance(room)
        elif action in ("intercept", "lock", "skipIntercept") and phase == "intercept":
            if uid != side.speaker:
                raise ValueError("Só o porta-voz marca a interceptação.")
            if side.locked:
                raise ValueError("A interceptação do seu time já está travada.")
            if action == "intercept":
                if index is not None and not self._index(index):
                    raise ValueError("Escolha uma palavra do tabuleiro.")
                side.intercept = index
            elif action == "skipIntercept":
                side.intercept = None
                side.locked = True
                if all(s.locked for s in self.sides.values()):
                    self._advance(room)
            elif side.intercept is None:
                raise ValueError("Marque uma palavra antes de travar.")
            else:
                side.locked = True
                if all(s.locked for s in self.sides.values()):
                    self._advance(room)
        elif action == "suggest" and phase in ("intercept", "guess"):
            if uid in (side.captain, side.speaker) or not self._index(index):
                raise ValueError("Só os investigadores sugerem palavras.")
            mine = side.suggestions.setdefault(uid, [])
            if index in mine:
                mine.remove(index)
            else:
                mine.append(index)
                del mine[:-(1 if phase == "intercept" else side.limit)]
            if not mine:
                del side.suggestions[uid]
        elif action in ("pick", "confirm") and phase == "guess":
            if uid != side.speaker:
                raise ValueError("Só o porta-voz registra os palpites.")
            if side.confirmed:
                raise ValueError("Os palpites do seu time já foram confirmados.")
            if action == "pick":
                if not self._index(index):
                    raise ValueError("Escolha uma palavra do tabuleiro.")
                if index in side.picks:
                    side.picks.remove(index)
                elif len(side.picks) >= side.limit:
                    raise ValueError(f"A pista vale no máximo {side.limit} "
                                     f"{'palavra' if side.limit == 1 else 'palavras'}.")
                else:
                    side.picks.append(index)
            elif not side.picks:
                raise ValueError("Escolha pelo menos uma palavra.")
            else:
                side.confirmed = True
                if all(s.confirmed for s in self.sides.values()):
                    self._advance(room)
        else:
            raise ValueError("Ação indisponível agora.")

    def _advance(self, room):
        if room.phase == "hint":
            self._enter(room, "intercept")
        elif room.phase == "intercept":
            # Whatever each spokesperson marked counts, confirmed or not.
            for side in self.sides.values():
                side.locked = True
                side.suggestions = {}
            self._enter(room, "guess")
        elif room.phase == "guess":
            self._reveal(room)

    def _reveal(self, room):
        self._cancel()
        result = {}
        for team, rival in zip(TEAMS, TEAMS[::-1]):
            side = self.sides[team]
            hits = [i for i in side.picks if i in side.targets]
            caught = side.intercept is not None and side.intercept in self.sides[rival].targets
            # Marking the black card, as a guess or as the interception, knocks the team out.
            black = self.black is not None and (self.black in side.picks or side.intercept == self.black)
            if black:
                self.eliminated.append(team)
            # A perfect clue: the team found every word the captain announced, worth one more point.
            perfect = side.count is not None and len(hits) == side.count
            self.score[team]["guesses"] += len(hits) + int(perfect)
            self.score[team]["intercepts"] += int(caught)
            result[team] = dict(targets=list(side.targets), picks=list(side.picks), hits=hits,
                                intercept=side.intercept, intercepted=caught, perfect=perfect,
                                points=len(hits) + int(perfect) + int(caught), black=black)
        self.result = result
        self.history.append(dict(round=room.round, tiebreak=self.tiebreak,
                                 clues={team: self.sides[team].clue for team in TEAMS},
                                 counts={team: self.sides[team].count for team in TEAMS},
                                 points={team: result[team]["points"] for team in TEAMS},
                                 eliminated=list(self.eliminated)))
        room.phase = "reveal"

    def _next(self, room):
        if self.eliminated:
            room.phase = "final"
        elif room.round < self.rounds:
            self._deal(room)
        elif not self.tiebreak and self.winner() is None:
            self._deal(room)
            self.tiebreak = True
        else:
            room.phase = "final"

    def update(self, room):
        """After a join or leave: seat returning members, replace an absent spokesperson, pause short teams."""
        if room.phase not in ACTIVE:
            return
        seated = {uid for side in self.sides.values() for uid in side.members}
        for player in room.players.values():
            team = self.teams.get(player.id)
            if player.online and player.id not in seated and team in self.sides:
                self.sides[team].members.append(player.id)
        for side in self.sides.values():
            self._seat_speaker(room, side)
        short = self.short(room)
        if short and not self.paused:
            self.left = self._left()
            self._cancel()
            self.paused = True
        elif not short and self.paused:
            self.paused = False
            limit = PACES[self.pace][room.phase]
            if limit > 0:
                self._schedule(room, min(limit, max(self.left, RESUME_SECONDS)))

    def _seat_speaker(self, room, side, force=False):
        if not force and self._online(room, side.speaker):
            return
        others = [uid for uid in side.members
                  if uid not in (side.captain, side.speaker) and self._online(room, uid)]
        if others:
            # The team's marks stay with the team, so the new spokesperson inherits them.
            side.speaker = min(others, key=lambda uid: self.spoke[uid])
            side.suggestions.pop(side.speaker, None)

    def _enter(self, room, phase):
        room.phase = phase
        self._cancel()
        self.paused = False
        limit = PACES[self.pace][phase]
        if limit > 0:
            self._schedule(room, limit)
        self.update(room)

    def _schedule(self, room, seconds):
        loop = asyncio.get_running_loop()
        self._deadline = loop.time() + seconds
        self._timer = loop.call_at(self._deadline, self._expire, room, self.token, room.phase)

    def _expire(self, room, token, phase):
        if token != self.token or phase != room.phase or self.paused:
            return
        self._timer = None
        self._advance(room)
        room.changed()

    def _cancel(self):
        if self._timer:
            self._timer.cancel()
        self._timer = None
        self._deadline = None

    def _left(self):
        if self._deadline is None:
            return 0.0
        return max(0.0, self._deadline - asyncio.get_running_loop().time())

    def remaining(self):
        """Milliseconds left in the current step, frozen while paused."""
        return math.ceil(1000 * (self.left if self.paused else self._left()))

    def snapshot(self, room, uid):
        phase = room.phase
        present = room.players
        data = dict(rounds=self.rounds, pace=self.pace, seconds=PACES[self.pace],
                    size=self.size, blackCard=self.black_card, eliminated=list(self.eliminated),
                    teams={u: t for u, t in self.teams.items() if u in present},
                    pending={u: t for u, t in self.pending.items() if u in present},
                    score={team: dict(self.score[team]) for team in TEAMS},
                    history=[dict(entry) for entry in self.history],
                    tiebreak=self.tiebreak, paused=self.paused)
        if phase in ACTIVE or phase == "reveal":
            data["board"] = list(self.board)
            data["sides"] = {team: side.public(phase) for team, side in self.sides.items()}
            team, side = self.side_of(uid)
            if side:
                role = ("captain" if uid == side.captain else
                        "speaker" if uid == side.speaker else "investigator")
                data["me"] = dict(team=team, role=role)
            if phase == "reveal" and self.black is not None:
                data["black"] = self.black
            if side and phase in ACTIVE:
                if role == "captain":
                    data["targets"] = list(side.targets)
                    # Both captains know the black card, so they can steer clear of it.
                    if self.black is not None:
                        data["black"] = self.black
                    if phase == "hint":
                        data["myClue"] = side.clue
                        data["myCount"] = side.count
                data["intercept"] = side.intercept
                data["picks"] = list(side.picks)
                data["suggestions"] = {u: list(marks) for u, marks in side.suggestions.items()}
            if self.paused:
                data["short"] = self.short(room)
        if phase == "reveal":
            data["result"] = {team: dict(outcome) for team, outcome in self.result.items()}
        if phase == "final":
            data["winner"] = self.winner()
        return data
