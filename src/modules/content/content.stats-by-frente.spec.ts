import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import {
  FileContent,
  FileContentSchema,
} from '../file-content/file-content.schema';
import { Frente, FrenteSchema } from '../frente/frente.schema';
import { Subject, SubjectSchema } from '../questao/subject/subject.schema';
import { ContentRepository } from './content.repository';
import { Content, ContentSchema } from './content.schema';
import { StatusContent } from './enums/status-content.enum';

/**
 * Tabela de conteúdos do Monitoramento (tickets/067).
 *
 * ⚠️ Mongo real: o bug era o `$lookup` comparar o id em texto com o `_id`
 * (ObjectId). Em homol `contents.subject` e `subjects.frente` estão 100% em
 * texto; o teste grava os dois formatos para cobrir dado antigo e novo.
 */
describe('estatísticas de conteúdo por frente — Mongo real', () => {
  let mongo: MongoMemoryServer | undefined;
  let mod: TestingModule;
  let repo: ContentRepository;
  let contents: Model<Content>;
  let subjects: Model<Subject>;
  let frentes: Model<Frente>;

  beforeAll(async () => {
    const uri =
      process.env.MONGODB_TEST_URI ??
      (mongo = await MongoMemoryServer.create()).getUri();
    mod = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(uri),
        MongooseModule.forFeature([
          { name: Content.name, schema: ContentSchema },
          { name: Subject.name, schema: SubjectSchema },
          { name: Frente.name, schema: FrenteSchema },
          { name: FileContent.name, schema: FileContentSchema },
        ]),
      ],
      providers: [ContentRepository],
    }).compile();
    repo = mod.get(ContentRepository);
    contents = mod.get(getModelToken(Content.name));
    subjects = mod.get(getModelToken(Subject.name));
    frentes = mod.get(getModelToken(Frente.name));
  }, 60000);

  afterAll(async () => {
    await mod?.close();
    await mongo?.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      contents.deleteMany({}),
      subjects.deleteMany({}),
      frentes.deleteMany({}),
    ]);
  });

  const conteudo = (subject: unknown, status: StatusContent, extra = {}) => ({
    title: 't',
    status,
    subject,
    userId: 'u1',
    order: 0,
    ...extra,
  });

  it('conta por frente com os ids gravados em texto (como em homol)', async () => {
    const frente = await frentes.create({ nome: 'Álgebra' });
    const tema = await subjects.create({
      name: 'Funções',
      frente: String(frente._id),
    });
    const id = String(tema._id);
    await contents.create([
      conteudo(id, StatusContent.Approved),
      conteudo(id, StatusContent.Approved),
      conteudo(id, StatusContent.Pending),
      conteudo(id, StatusContent.Pending_Upload),
      conteudo(id, StatusContent.Approved, { deleted: true }),
    ]);

    const [linha, ...resto] = await repo.getStatsByFrente();

    expect(resto).toHaveLength(0);
    expect(linha).toMatchObject({
      frente: 'Álgebra',
      aprovados: 2,
      pendentes: 1,
      pendentes_upload: 1,
      reprovados: 0,
      total: 4,
    });
  });

  it('também acha os ids gravados como ObjectId', async () => {
    const frente = await frentes.create({ nome: 'Geometria' });
    const tema = await subjects.create({
      name: 'Triângulos',
      frente: new Types.ObjectId(String(frente._id)),
    });
    await contents.create([
      conteudo(new Types.ObjectId(String(tema._id)), StatusContent.Rejected),
    ]);

    const linhas = await repo.getStatsByFrente();

    expect(linhas).toEqual([
      expect.objectContaining({ frente: 'Geometria', reprovados: 1, total: 1 }),
    ]);
  });
});
