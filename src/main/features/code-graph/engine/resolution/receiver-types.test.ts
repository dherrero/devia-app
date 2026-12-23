import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getCallers, getImpact } from '../graph/traversal';
import { resolveReferences } from './resolver';
import { createHarness, type Harness } from './test-support';

// Receiver type inference (S-44 T-515): a call on a receiver that is not `this`, `super` or an
// import binding reaches the method through the declared/initializer type of the receiver.

let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(() => h.close());

const LOGGER =
  'export class Logger {\n  info(m: string): void {}\n  child(s: string): Logger {\n    return new Logger();\n  }\n}\n';

function calls(file: string, qname: string): string[] {
  return [...new Set(h.targets(h.sym(file, qname).id, 'calls'))].sort();
}

describe('receiver type inference — TypeScript', () => {
  it('follows a field declared as a constructor parameter property', async () => {
    await h.addFiles({
      'src/logger.ts': LOGGER,
      'src/s.ts':
        "import { Logger } from './logger';\nexport class S {\n  constructor(private log: Logger) {}\n  run(): void {\n    this.log.info('x');\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/s.ts', 'S.run')).toEqual([h.sym('src/logger.ts', 'Logger.info').id]);
  });

  it('follows a field typed by its `new` initializer, generic arguments included', async () => {
    await h.addFiles({
      'src/repo.ts':
        'export class Repo<T> {\n  save(item: T): void {}\n}\n',
      'src/s.ts':
        "import { Repo } from './repo';\ninterface User { id: string }\nexport class S {\n  private repo = new Repo<User>();\n  f(u: User): void {\n    this.repo.save(u);\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/s.ts', 'S.f')).toEqual([h.sym('src/repo.ts', 'Repo.save').id]);
  });

  it('follows a local initialised with `new`, also from a nested callback', async () => {
    await h.addFiles({
      'src/logger.ts': LOGGER,
      'src/main.ts':
        "import { Logger } from './logger';\nexport function main(xs: string[]): void {\n  const log = new Logger();\n  log.child('b');\n  xs.forEach((x) => log.info(x));\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/main.ts', 'main')).toEqual(
      [h.sym('src/logger.ts', 'Logger.child').id, h.sym('src/logger.ts', 'Logger.info').id].sort(),
    );
  });

  it('follows a typed parameter, through a re-exporting index and a type-only import', async () => {
    await h.addFiles({
      'src/services/user-service.ts':
        'export class UserService {\n  register(): string {\n    return "";\n  }\n}\n',
      'src/services/index.ts': "export { UserService } from './user-service';\n",
      'src/h.ts':
        "import type { UserService } from './services';\nexport function h(users: UserService): void {\n  users.register();\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/h.ts', 'h')).toEqual([
      h.sym('src/services/user-service.ts', 'UserService.register').id,
    ]);
  });

  it('substitutes a generic return type: `repo.get(): T` with `repo: InMemoryRepository<Order>`', async () => {
    await h.addFiles({
      'src/order.ts': 'export class Order {\n  markPaid(): void {}\n  total(): number {\n    return 1;\n  }\n}\n',
      'src/repository.ts':
        'export class InMemoryRepository<T extends { id: string }> {\n  get(id: string): T {\n    throw new Error(id);\n  }\n}\n',
      'src/order-service.ts':
        "import { Order } from './order';\nimport { InMemoryRepository } from './repository';\nexport class OrderService {\n  private readonly repo = new InMemoryRepository<Order>();\n  pay(id: string): number {\n    const order = this.repo.get(id);\n    order.markPaid();\n    return order.total();\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/order-service.ts', 'OrderService.pay')).toEqual(
      [
        h.sym('src/repository.ts', 'InMemoryRepository.get').id,
        h.sym('src/order.ts', 'Order.markPaid').id,
        h.sym('src/order.ts', 'Order.total').id,
      ].sort(),
    );
  });

  it('follows chains: field of a typed field, a call result used directly, a declared return type', async () => {
    await h.addFiles({
      'src/logger.ts': LOGGER,
      'src/bus.ts':
        "import { Logger } from './logger';\nexport class Bus {\n  readonly log: Logger = new Logger();\n  logger(): Logger {\n    return this.log;\n  }\n}\n",
      'src/app.ts':
        "import { Bus } from './bus';\nexport class App {\n  constructor(private readonly bus: Bus) {}\n  run(): void {\n    this.bus.log.info('a');\n    this.bus.logger().child('c');\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/app.ts', 'App.run')).toEqual(
      [
        h.sym('src/bus.ts', 'Bus.logger').id,
        h.sym('src/logger.ts', 'Logger.child').id,
        h.sym('src/logger.ts', 'Logger.info').id,
      ].sort(),
    );
  });

  it('targets the interface method when the receiver is declared with the interface type', async () => {
    await h.addFiles({
      'src/repo.ts':
        'export interface Repository<T> {\n  get(id: string): T;\n}\nexport class Impl<T> implements Repository<T> {\n  get(id: string): T {\n    throw new Error(id);\n  }\n}\n',
      'src/s.ts':
        "import { Repository } from './repo';\nexport function f(r: Repository<string>): void {\n  r.get('1');\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/s.ts', 'f')).toEqual([h.sym('src/repo.ts', 'Repository.get', 'method').id]);
  });

  it('stays silent on an untyped receiver instead of guessing by method name', async () => {
    await h.addFiles({
      'src/logger.ts': LOGGER,
      'src/s.ts':
        "import { Logger } from './logger';\nexport function info(): void {}\nexport function f(log, other: Logger): void {\n  log.info('x');\n  const info = (other as unknown) as { go(): void };\n  info.go();\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/s.ts', 'f')).toEqual([]);
  });

  it('a local shadows a module-level symbol of the same name', async () => {
    await h.addFiles({
      'src/s.ts':
        "export const log = { info(): void {} };\nexport function f(): void {\n  const log = make();\n  log.info();\n}\nfunction make(): unknown {\n  return 1;\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('src/s.ts', 'f')).toEqual([h.sym('src/s.ts', 'make').id]);
  });

  it('a method\'s own type parameter shadows the class binding of the same name', async () => {
    await h.addFiles({
      'src/order.ts': 'export class Order {\n  pay(): void {}\n}\n',
      'src/repo.ts':
        'export class Repo<T> {\n  get(): T {\n    throw 1;\n  }\n  map<T>(f: () => T): T {\n    return f();\n  }\n}\n',
      'src/m.ts':
        "import { Repo } from './repo';\nimport { Order } from './order';\nexport function f(r: Repo<Order>): void {\n  r.map(() => 1).pay();\n  r.get().pay();\n}\n",
    });
    resolveReferences(h.q, h.root);
    const pay = h.sym('src/order.ts', 'Order.pay').id;
    const fromF = h.targets(h.sym('src/m.ts', 'f').id, 'calls');
    // Only `r.get().pay()` reaches Order.pay; `map`'s T is its own, unbound.
    expect(fromF.filter((t) => t === pay)).toHaveLength(1);
  });

  it('re-resolving only the caller still sees the bindings of an untouched file that declares the type', async () => {
    await h.addFiles({
      'src/user.ts': 'export class User {\n  hello(): void {}\n}\n',
      'src/user-service.ts':
        "import { User } from './user';\nexport class UserService {\n  find(): User {\n    return new User();\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    await h.addFiles({
      'src/app.ts':
        "import { UserService } from './user-service';\nexport function app(s: UserService): void {\n  s.find().hello();\n}\n",
    });
    resolveReferences(h.q, h.root, ['src/app.ts']);
    expect(calls('src/app.ts', 'app')).toEqual(
      [h.sym('src/user-service.ts', 'UserService.find').id, h.sym('src/user.ts', 'User.hello').id].sort(),
    );
  });
});

describe('receiver type inference — Java', () => {
  const J = 'src/main/java/com/acme';
  const JLOGGER =
    'package com.acme.core;\npublic class Logger {\n  public Logger(String s) {}\n  public void info(String m) {}\n  public Logger child(String s) {\n    return new Logger(s);\n  }\n}\n';
  const IDENTIFIED = 'package com.acme.model;\npublic interface Identified {\n  String getId();\n}\n';
  const ENTITY =
    'package com.acme.model;\npublic abstract class Entity implements Identified {\n  @Override\n  public String getId() {\n    return "";\n  }\n}\n';
  const ORDER =
    'package com.acme.model;\nimport java.util.List;\npublic class Order extends Entity {\n  public static class Line {\n    public long total() {\n      return 1;\n    }\n  }\n  private List<Line> lines;\n  public void markPaid() {}\n  public long total() {\n    long sum = 0;\n    for (Line l : lines) {\n      sum += l.total();\n    }\n    return sum;\n  }\n}\n';
  const REPOSITORY =
    'package com.acme.service;\nimport com.acme.model.Identified;\npublic interface Repository<T extends Identified> {\n  T get(String id);\n  void save(T item);\n}\n';
  const IN_MEMORY =
    'package com.acme.service;\nimport com.acme.model.Identified;\npublic class InMemoryRepository<T extends Identified> implements Repository<T> {\n  @Override\n  public T get(String id) {\n    return null;\n  }\n  @Override\n  public void save(T item) {\n    System.out.println(item.getId());\n  }\n}\n';

  function jcalls(file: string, qname: string): string[] {
    return calls(`${J}/${file}`, qname);
  }
  function jsym(file: string, qname: string): string {
    return h.sym(`${J}/${file}`, qname, 'method').id;
  }

  it('follows a local built with `new`, a typed parameter and a captured local inside a lambda', async () => {
    await h.addFiles({
      [`${J}/core/Logger.java`]: JLOGGER,
      [`${J}/App.java`]:
        'package com.acme;\nimport com.acme.core.Logger;\nimport java.util.List;\npublic class App {\n  void main(List<String> xs, Logger given) {\n    Logger log = new Logger("a");\n    log.child("b");\n    var other = log.child("c");\n    other.info("x");\n    xs.forEach(x -> given.info(x));\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(jcalls('App.java', 'App.main')).toEqual(
      [jsym('core/Logger.java', 'Logger.child'), jsym('core/Logger.java', 'Logger.info')].sort(),
    );
  });

  it('follows a field declared with an interface type to the interface method, not the impl', async () => {
    await h.addFiles({
      [`${J}/model/Identified.java`]: IDENTIFIED,
      [`${J}/model/Entity.java`]: ENTITY,
      [`${J}/model/User.java`]: 'package com.acme.model;\npublic class User extends Entity {\n  public String getName() {\n    return "";\n  }\n}\n',
      [`${J}/service/Repository.java`]: REPOSITORY,
      [`${J}/service/InMemoryRepository.java`]: IN_MEMORY,
      [`${J}/service/UserService.java`]:
        'package com.acme.service;\nimport com.acme.model.User;\npublic class UserService {\n  private final Repository<User> repo = new InMemoryRepository<>();\n  public User find(String id) {\n    return repo.get(id);\n  }\n  public String name(String id) {\n    this.repo.save(null);\n    return find(id).getName() + repo.get(id).getId();\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(jcalls('service/UserService.java', 'UserService.find')).toEqual([jsym('service/Repository.java', 'Repository.get')]);
    expect(jcalls('service/UserService.java', 'UserService.name')).toEqual(
      [
        jsym('service/Repository.java', 'Repository.save'),
        jsym('service/Repository.java', 'Repository.get'),
        jsym('service/UserService.java', 'UserService.find'),
        jsym('model/User.java', 'User.getName'),
        jsym('model/Entity.java', 'Entity.getId'),
      ].sort(),
    );
  });

  it('follows an enhanced-for variable, a catch parameter and a bounded type parameter', async () => {
    await h.addFiles({
      [`${J}/model/Identified.java`]: IDENTIFIED,
      [`${J}/model/Entity.java`]: ENTITY,
      [`${J}/model/Order.java`]: ORDER,
      [`${J}/service/Repository.java`]: REPOSITORY,
      [`${J}/service/InMemoryRepository.java`]: IN_MEMORY,
      [`${J}/core/DomainException.java`]:
        'package com.acme.core;\npublic class DomainException extends RuntimeException {\n  public String getCode() {\n    return "";\n  }\n}\n',
      [`${J}/api/Router.java`]:
        'package com.acme.api;\nimport com.acme.core.DomainException;\npublic class Router {\n  public String dispatch() {\n    try {\n      return "";\n    } catch (DomainException e) {\n      return e.getCode();\n    }\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(jcalls('model/Order.java', 'Order.total')).toEqual([jsym('model/Order.java', 'Order.Line.total')]);
    expect(jcalls('api/Router.java', 'Router.dispatch')).toEqual([jsym('core/DomainException.java', 'DomainException.getCode')]);
    expect(jcalls('service/InMemoryRepository.java', 'InMemoryRepository.save')).toEqual([
      jsym('model/Identified.java', 'Identified.getId'),
    ]);
  });

  it('substitutes generic arguments through a field and a chained call', async () => {
    await h.addFiles({
      [`${J}/model/Identified.java`]: IDENTIFIED,
      [`${J}/model/Entity.java`]: ENTITY,
      [`${J}/model/Order.java`]: ORDER,
      [`${J}/service/Repository.java`]: REPOSITORY,
      [`${J}/service/InMemoryRepository.java`]: IN_MEMORY,
      [`${J}/service/OrderService.java`]:
        'package com.acme.service;\nimport com.acme.model.Order;\npublic class OrderService {\n  private final InMemoryRepository<Order> repo = new InMemoryRepository<>();\n  public long pay(String id) {\n    Order order = this.repo.get(id);\n    order.markPaid();\n    return repo.get(id).total();\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(jcalls('service/OrderService.java', 'OrderService.pay')).toEqual(
      [
        jsym('service/InMemoryRepository.java', 'InMemoryRepository.get'),
        jsym('model/Order.java', 'Order.markPaid'),
        jsym('model/Order.java', 'Order.total'),
      ].sort(),
    );
  });

  it('tells a field from a method of the same name (`events` vs `events()`)', async () => {
    await h.addFiles({
      [`${J}/core/Bus.java`]: 'package com.acme.core;\npublic class Bus<T> {\n  public void publish(T e) {}\n  public void subscribe() {}\n}\n',
      [`${J}/core/Service.java`]:
        'package com.acme.core;\npublic class Service {\n  private final Bus<String> events = new Bus<>();\n  public Bus<String> events() {\n    return events;\n  }\n  void open() {\n    events.publish("x");\n  }\n}\n',
      [`${J}/App.java`]:
        'package com.acme;\nimport com.acme.core.Service;\npublic class App {\n  void main(Service s) {\n    s.events().subscribe();\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(jcalls('core/Service.java', 'Service.open')).toEqual([jsym('core/Bus.java', 'Bus.publish')]);
    expect(jcalls('App.java', 'App.main')).toEqual(
      [jsym('core/Service.java', 'Service.events'), jsym('core/Bus.java', 'Bus.subscribe')].sort(),
    );
  });

  it('a generic method\'s own type parameter shadows the class binding of the same name', async () => {
    await h.addFiles({
      'src/main/java/p/Order.java': 'package p;\npublic class Order { public void pay() {} }\n',
      'src/main/java/p/Box.java':
        'package p;\npublic class Box<T> {\n  public T get() { return null; }\n  public <T> T conv(Object o) { return null; }\n}\n',
      'src/main/java/p/C.java':
        'package p;\npublic class C {\n  void run(Box<Order> b) {\n    b.conv(null).pay();\n  }\n  void ok(Box<Order> b) {\n    b.get().pay();\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    const pay = h.sym('src/main/java/p/Order.java', 'Order.pay').id;
    expect(h.targets(h.sym('src/main/java/p/C.java', 'C.run').id, 'calls')).not.toContain(pay);
    expect(h.targets(h.sym('src/main/java/p/C.java', 'C.ok').id, 'calls')).toContain(pay);
  });

  it('stays silent on untyped lambda parameters and unknown computed receivers', async () => {
    await h.addFiles({
      [`${J}/core/Logger.java`]: JLOGGER,
      [`${J}/App.java`]:
        'package com.acme;\nimport com.acme.core.Logger;\nimport java.util.List;\npublic class App {\n  private Logger log;\n  void info(String s) {}\n  void run(List<Logger> xs, String[] args) {\n    xs.forEach(log -> log.info("x"));\n    args[0].info();\n    String.valueOf(1).info();\n  }\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(jcalls('App.java', 'App.run')).toEqual([]);
  });
});

describe('receiver type inference — Go', () => {
  const MOD = 'module example.com/m\n\ngo 1.22\n';
  const CORE =
    'package core\n\ntype Logger struct{ scope string }\n\nfunc NewLogger(s string) *Logger {\n\treturn &Logger{scope: s}\n}\n\nfunc (l *Logger) Info(m string) {}\n\nfunc (l *Logger) Child(s string) *Logger {\n\treturn NewLogger(s)\n}\n';
  const MODEL =
    'package model\n\ntype Identified interface {\n\tID() string\n}\n\ntype base struct{ id string }\n\nfunc (b base) ID() string {\n\treturn b.id\n}\n\ntype User struct {\n\tbase\n\tName string\n}\n\ntype Order struct {\n\tbase\n}\n\nfunc (o *Order) MarkPaid() {}\n';
  const STORE =
    'package store\n\nimport "example.com/m/model"\n\ntype Store interface {\n\tGet(id string) (model.Identified, error)\n\tSave(item model.Identified)\n}\n\ntype Memory struct{}\n\nfunc (m *Memory) Get(id string) (model.Identified, error) {\n\treturn nil, nil\n}\n\nfunc (m *Memory) Save(item model.Identified) {\n\t_ = item.ID()\n}\n';

  function gfn(file: string, qname: string): string[] {
    return calls(file, qname);
  }

  it('follows a local typed by a function\'s declared return type, chained and captured', async () => {
    await h.addFiles({
      'go.mod': MOD,
      'core/logger.go': CORE,
      'main.go':
        'package main\n\nimport "example.com/m/core"\n\nfunc run(xs []string) {\n\tlog := core.NewLogger("s")\n\tlog.Child("a").Info("x")\n\tfor _, x := range xs {\n\t\tfunc() { log.Info(x) }()\n\t}\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(gfn('main.go', 'run')).toEqual(
      [h.sym('core/logger.go', 'NewLogger').id, h.sym('core/logger.go', 'Logger.Child').id, h.sym('core/logger.go', 'Logger.Info').id].sort(),
    );
  });

  it('resolves methods declared on a generic type (`func (b *Box[T]) Get()`)', async () => {
    await h.addFiles({
      'go.mod': MOD,
      'box/box.go':
        'package box\n\ntype Box[T any] struct{ v T }\n\nfunc New[T any](v T) *Box[T] {\n\treturn &Box[T]{v: v}\n}\n\nfunc (b *Box[T]) Get() T {\n\treturn b.v\n}\n\nfunc (b *Box[T]) Peek() T {\n\treturn b.Get()\n}\n',
      'main.go':
        'package main\n\nimport "example.com/m/box"\n\nfunc run() {\n\tb := box.New(1)\n\tb.Get()\n\tvar c box.Box[int]\n\tc.Get()\n}\n',
    });
    resolveReferences(h.q, h.root);
    const get = h.sym('box/box.go', 'Box.Get', 'method').id;
    expect(gfn('box/box.go', 'Box.Peek')).toEqual([get]);
    expect(gfn('main.go', 'run')).toEqual([h.sym('box/box.go', 'New').id, get].sort());
  });

  it('follows struct field types to the interface method, an interface parameter, and the first of several results', async () => {
    await h.addFiles({
      'go.mod': MOD,
      'model/model.go': MODEL,
      'store/store.go': STORE,
      'service/users.go':
        'package service\n\nimport (\n\t"example.com/m/model"\n\t"example.com/m/store"\n)\n\ntype Users struct {\n\tstore store.Store\n}\n\nfunc (s *Users) Register(u *model.User) string {\n\ts.store.Save(u)\n\titem, err := s.store.Get("1")\n\t_ = err\n\treturn item.ID() + u.ID()\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(gfn('service/users.go', 'Users.Register')).toEqual(
      [
        h.sym('store/store.go', 'Store.Save', 'method').id,
        h.sym('store/store.go', 'Store.Get', 'method').id,
        h.sym('model/model.go', 'Identified.ID', 'method').id,
        h.sym('model/model.go', 'base.ID', 'method').id,
      ].sort(),
    );
    expect(gfn('store/store.go', 'Memory.Save')).toEqual([h.sym('model/model.go', 'Identified.ID', 'method').id]);
  });

  it('follows type assertions and type switch aliases', async () => {
    await h.addFiles({
      'go.mod': MOD,
      'model/model.go': MODEL,
      'service/orders.go':
        'package service\n\nimport "example.com/m/model"\n\nfunc Pay(item model.Identified) {\n\torder := item.(*model.Order)\n\torder.MarkPaid()\n\tswitch v := item.(type) {\n\tcase *model.User:\n\t\t_ = v.Name\n\t\tv.ID()\n\tcase *model.Order:\n\t\tv.MarkPaid()\n\t}\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(gfn('service/orders.go', 'Pay')).toEqual(
      [h.sym('model/model.go', 'Order.MarkPaid', 'method').id, h.sym('model/model.go', 'base.ID', 'method').id].sort(),
    );
  });

  it('a parameter shadows an imported package of the same name; untyped values stay silent', async () => {
    await h.addFiles({
      'go.mod': MOD,
      'model/model.go': MODEL,
      'store/store.go': STORE + '\nfunc NewMemory() *Memory {\n\treturn &Memory{}\n}\n',
      'main.go':
        'package main\n\nimport "example.com/m/store"\n\nfunc run(store store.Store, m map[string]*store.Memory, fs []func()) {\n\tstore.Save(nil)\n\tv, ok := m["a"]\n\t_ = ok\n\tv.Save(nil)\n\tfor _, f := range fs {\n\t\tf()\n\t}\n}\n',
    });
    resolveReferences(h.q, h.root);
    expect(gfn('main.go', 'run')).toEqual([h.sym('store/store.go', 'Store.Save', 'method').id]);
  });
});

describe('receiver type inference — Dart', () => {
  const PUB = 'name: app\n';
  const DLOGGER =
    "class Logger {\n  Logger(this.scope);\n  Logger.root() : scope = '';\n  final String scope;\n  void info(String m) {}\n  Logger child(String s) => Logger(s);\n}\n";
  const ENTITY = 'abstract class Entity {\n  String get id;\n  String describe() => id;\n}\n';
  const ORDER =
    "import 'entity.dart';\nclass Order extends Entity {\n  @override\n  String get id => '';\n  void markPaid() {}\n}\n";
  const REPO =
    "import 'package:app/models/entity.dart';\nclass InMemoryRepository<T extends Entity> {\n  T get(String id) => throw 1;\n  void save(T item) {\n    item.describe();\n  }\n}\n";

  it('follows `final x = Foo()`, a named constructor, a typed parameter and a captured local', async () => {
    await h.addFiles({
      'pubspec.yaml': PUB,
      'lib/core/logger.dart': DLOGGER,
      'lib/app.dart': "export 'core/logger.dart';\n",
      'lib/main.dart':
        "import 'package:app/app.dart';\nvoid main(List<String> xs, Logger given) {\n  final log = Logger('a');\n  log.child('b');\n  Logger.root().info('r');\n  xs.forEach((x) => given.info(x));\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('lib/main.dart', 'main')).toEqual(
      [h.sym('lib/core/logger.dart', 'Logger.child').id, h.sym('lib/core/logger.dart', 'Logger.info').id].sort(),
    );
  });

  it('follows fields, generic substitution, a bounded type parameter, for-in and `on T catch (e)`', async () => {
    await h.addFiles({
      'pubspec.yaml': PUB,
      'lib/models/entity.dart': ENTITY,
      'lib/models/order.dart': ORDER,
      'lib/errors.dart': 'class DomainException implements Exception {\n  String code() => "";\n}\n',
      'lib/services/repository.dart': REPO,
      'lib/services/order_service.dart':
        "import 'package:app/models/order.dart';\nimport '../errors.dart';\nimport 'repository.dart';\nclass OrderService {\n  final InMemoryRepository<Order> _repo = InMemoryRepository<Order>();\n  void pay(String id, List<Order> all) {\n    final order = _repo.get(id);\n    order.markPaid();\n    this._repo.get(id).markPaid();\n    for (Order o in all) {\n      o.describe();\n    }\n    try {} on DomainException catch (e) {\n      e.code();\n    }\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('lib/services/order_service.dart', 'OrderService.pay')).toEqual(
      [
        h.sym('lib/services/repository.dart', 'InMemoryRepository.get').id,
        h.sym('lib/models/order.dart', 'Order.markPaid').id,
        h.sym('lib/models/entity.dart', 'Entity.describe').id,
        h.sym('lib/errors.dart', 'DomainException.code').id,
      ].sort(),
    );
    expect(calls('lib/services/repository.dart', 'InMemoryRepository.save')).toEqual([
      h.sym('lib/models/entity.dart', 'Entity.describe').id,
    ]);
  });

  it('stays silent on a type the library does not import and on untyped closure parameters', async () => {
    await h.addFiles({
      'pubspec.yaml': PUB,
      'lib/core/logger.dart': DLOGGER,
      'lib/main.dart':
        "import 'package:logging/logging.dart';\nvoid main(List<Logger> xs, Logger log) {\n  log.info('x');\n  xs.forEach((l) => l.child('y'));\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('lib/main.dart', 'main')).toEqual([]);
  });

  it('types the receiver of a cascade instead of matching the bare method name', async () => {
    await h.addFiles({
      'pubspec.yaml': PUB,
      'lib/core/logger.dart': DLOGGER,
      'lib/main.dart':
        "import 'core/logger.dart';\nclass App {\n  void info(String m) {}\n  void run() {\n    Logger('a')\n      ..info('x');\n  }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(calls('lib/main.dart', 'App.run')).toEqual([h.sym('lib/core/logger.dart', 'Logger.info').id]);
  });
});

describe('receiver type inference — Python', () => {
  const PLOGGER =
    'class Logger:\n    def __init__(self, scope):\n        self.scope = scope\n\n    def info(self, m):\n        pass\n\n    def child(self, s) -> "Logger":\n        return Logger(s)\n';
  const PREPO =
    'class InMemoryRepository:\n    def __init__(self):\n        self._items = {}\n\n    def save(self, item):\n        pass\n\n    def get(self, ident):\n        return self._items[ident]\n';

  /** Member calls only: a Python constructor call (`Logger("a")`) is a `calls` edge to the class. */
  function pcalls(file: string, qname: string): string[] {
    return calls(file, qname).filter((id) => h.q.nodeById(id)?.kind !== 'class');
  }

  it('follows `self.x = Foo()` from __init__ in other methods, also through a module import', async () => {
    await h.addFiles({
      'shop/__init__.py': '',
      'shop/services/__init__.py': '',
      'shop/core/__init__.py': '',
      'shop/core/events.py': 'class EventBus:\n    def publish(self, e):\n        pass\n',
      'shop/services/repository.py': PREPO,
      'shop/services/order_service.py':
        'from shop.core.events import EventBus\nfrom . import repository\n\n\nclass OrderService:\n    def __init__(self):\n        self.events = EventBus()\n        self.repo = repository.InMemoryRepository()\n\n    def open(self, order):\n        self.repo.save(order)\n        self.events.publish(order)\n',
      'shop/app.py':
        'from shop.services.order_service import OrderService\n\n\ndef main():\n    svc = OrderService()\n    svc.events.publish(1)\n',
    });
    resolveReferences(h.q, h.root);
    expect(pcalls('shop/services/order_service.py', 'OrderService.open')).toEqual(
      [h.sym('shop/services/repository.py', 'InMemoryRepository.save').id, h.sym('shop/core/events.py', 'EventBus.publish').id].sort(),
    );
    expect(pcalls('shop/app.py', 'main')).toEqual([h.sym('shop/core/events.py', 'EventBus.publish').id]);
  });

  it('follows locals built from a class, chained returns, closures and annotated parameters', async () => {
    await h.addFiles({
      'shop/__init__.py': '',
      'shop/logging.py': PLOGGER,
      'shop/app.py':
        'from typing import Optional\nfrom shop.logging import Logger\n\n\ndef build(given: Optional[Logger], other: "Logger", xs):\n    log = Logger("a")\n    log.child("b").info("c")\n    for x in xs:\n        (lambda e: log.info(e))(x)\n    given.info("g")\n    other.info("o")\n',
    });
    resolveReferences(h.q, h.root);
    expect(pcalls('shop/app.py', 'build')).toEqual(
      [h.sym('shop/logging.py', 'Logger.child').id, h.sym('shop/logging.py', 'Logger.info').id].sort(),
    );
  });

  it('types an unannotated function by its returns only when every return agrees', async () => {
    await h.addFiles({
      'shop/__init__.py': '',
      'shop/router.py':
        'class Router:\n    def dispatch(self, c):\n        pass\n\n\nclass Other:\n    def dispatch(self, c):\n        pass\n',
      'shop/app.py':
        'from shop.router import Router, Other\n\n\ndef build():\n    r = Router()\n    return r\n\n\ndef either(flag):\n    if flag:\n        return Router()\n    return Other()\n\n\ndef main():\n    router = build()\n    router.dispatch("x")\n    either(True).dispatch("y")\n',
    });
    resolveReferences(h.q, h.root);
    expect(pcalls('shop/app.py', 'main')).toEqual(
      [h.sym('shop/app.py', 'build').id, h.sym('shop/app.py', 'either').id, h.sym('shop/router.py', 'Router.dispatch').id].sort(),
    );
  });

  it('stays silent on untyped parameters, conflicting assignments and untyped containers', async () => {
    await h.addFiles({
      'shop/__init__.py': '',
      'shop/services.py':
        'class OrderService:\n    def pay(self, i):\n        pass\n\n\nclass Audit:\n    def pay(self, i):\n        pass\n',
      'shop/repository.py': PREPO,
      'shop/handlers.py':
        'from shop.services import OrderService, Audit\nfrom shop.repository import InMemoryRepository\n\n\ndef handle_pay(orders, ident):\n    orders.pay(ident)\n    x = OrderService()\n    x = Audit()\n    x.pay(ident)\n    repo = InMemoryRepository()\n    order = repo.get(ident)\n    order.pay(ident)\n',
    });
    resolveReferences(h.q, h.root);
    expect(pcalls('shop/handlers.py', 'handle_pay')).toEqual([h.sym('shop/repository.py', 'InMemoryRepository.get').id]);
  });

  it('types an `except T as e` variable', async () => {
    await h.addFiles({
      'shop/__init__.py': '',
      'shop/errors.py': 'class DomainError(Exception):\n    def code(self):\n        return ""\n',
      'shop/app.py':
        'from shop import errors\n\n\ndef guard(work):\n    try:\n        work()\n    except errors.DomainError as err:\n        return err.code()\n',
    });
    resolveReferences(h.q, h.root);
    expect(pcalls('shop/app.py', 'guard')).toEqual([h.sym('shop/errors.py', 'DomainError.code').id]);
  });
});

describe('receiver type inference — injected dependency objects (CG-M1)', () => {
  const PORTS =
    'export interface SessionStore { collectAllStats(): number[]; }\nexport interface Lifecycle { projectMoved(a: string, b: string): void; }\n';
  const callersOf = (file: string, qname: string): string[] =>
    getCallers(h.q, h.sym(file, qname).id, { depth: 1 }).map((x) => x.node.qualifiedName).sort();

  it('inline object-typed deps resolves this.deps.x.m()', async () => {
    await h.addFiles({
      'src/ports.ts': PORTS,
      'src/uc.ts':
        "import type { SessionStore, Lifecycle } from './ports';\nexport class Agg {\n  constructor(private readonly deps: { sessions: SessionStore; routines?: Lifecycle }) {}\n  run() { return this.deps.sessions.collectAllStats(); }\n  move() { this.deps.routines?.projectMoved('a', 'b'); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports.ts', 'SessionStore.collectAllStats')).toEqual(['Agg.run']);
    expect(callersOf('src/ports.ts', 'Lifecycle.projectMoved')).toEqual(['Agg.move']);
  });

  it('resolves through a barrel type re-export and with doc comments between members', async () => {
    await h.addFiles({
      'src/ports/session.ts': PORTS,
      'src/ports/index.ts': "export type { SessionStore, Lifecycle } from './session';\n",
      'src/uc.ts':
        "import type { SessionStore, Lifecycle } from './ports';\nexport class Agg {\n  constructor(private readonly deps: {\n    sessions: SessionStore;\n    /** doc */\n    routines?: Lifecycle;\n  }) {}\n  run() { return this.deps.sessions.collectAllStats(); }\n  move() { this.deps.routines?.projectMoved('a', 'b'); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports/session.ts', 'SessionStore.collectAllStats')).toEqual(['Agg.run']);
    expect(callersOf('src/ports/session.ts', 'Lifecycle.projectMoved')).toEqual(['Agg.move']);
  });

  it('nested inline object resolves two levels', async () => {
    await h.addFiles({
      'src/ports.ts': PORTS,
      'src/uc.ts':
        "import type { SessionStore } from './ports';\nexport class Agg {\n  constructor(private deps: { a: { b: SessionStore } }) {}\n  run() { return this.deps.a.b.collectAllStats(); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports.ts', 'SessionStore.collectAllStats')).toEqual(['Agg.run']);
  });

  it('named interface deps still resolves', async () => {
    await h.addFiles({
      'src/ports.ts': PORTS,
      'src/uc.ts':
        "import type { SessionStore } from './ports';\ninterface Deps { sessions: SessionStore }\nexport class Agg {\n  constructor(private readonly deps: Deps) {}\n  run() { return this.deps.sessions.collectAllStats(); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports.ts', 'SessionStore.collectAllStats')).toEqual(['Agg.run']);
  });

  it('type alias deps resolves', async () => {
    await h.addFiles({
      'src/ports.ts': PORTS,
      'src/uc.ts':
        "import type { SessionStore } from './ports';\ntype Deps = { sessions: SessionStore };\nexport class Agg {\n  constructor(private readonly deps: Deps) {}\n  run() { return this.deps.sessions.collectAllStats(); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports.ts', 'SessionStore.collectAllStats')).toEqual(['Agg.run']);
  });

  it('ambiguous member yields no edge', async () => {
    await h.addFiles({
      'src/ports.ts': 'export interface A { go(): void; }\nexport interface B { go(): void; }\n',
      'src/uc.ts':
        "import type { A, B } from './ports';\nexport class Agg {\n  constructor(private readonly deps: { x: A | B }) {}\n  run() { this.deps.x.go(); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports.ts', 'A.go')).toEqual([]);
    expect(callersOf('src/ports.ts', 'B.go')).toEqual([]);
  });

  it('non-property constructor parameter is not a field', async () => {
    await h.addFiles({
      'src/ports.ts': PORTS,
      'src/uc.ts':
        "import type { SessionStore } from './ports';\nexport class Agg {\n  deps: any;\n  constructor(deps: { sessions: SessionStore }) { this.deps = deps; }\n  run() { return this.deps.sessions.collectAllStats(); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    expect(callersOf('src/ports.ts', 'SessionStore.collectAllStats')).toEqual([]);
  });

  it('call through the port reaches the interface member and its implementers via dispatch', async () => {
    await h.addFiles({
      'src/ports.ts': PORTS,
      'src/impl.ts': "import type { SessionStore } from './ports';\nexport class FsStore implements SessionStore { collectAllStats() { return []; } }\n",
      'src/uc.ts':
        "import type { SessionStore } from './ports';\nexport class Agg {\n  constructor(private readonly deps: { sessions: SessionStore }) {}\n  run() { return this.deps.sessions.collectAllStats(); }\n}\n",
    });
    resolveReferences(h.q, h.root);
    const hits = getCallers(h.q, h.sym('src/impl.ts', 'FsStore.collectAllStats').id, { depth: 1, includeInheritance: true });
    expect(hits.map((x) => [x.node.qualifiedName, x.via])).toEqual([['Agg.run', 'dispatch']]);
  });
});

describe('typed object literal members (CG-M2)', () => {
  const PORT =
    'export interface SessionStore { collectAllStats(): number[]; list(): string[]; }\nexport interface Routines { runNow(id: string): void; }\nexport interface Bridge { routines: Routines; ping(): void; }\n';

  it('object literal with a declared type produces property nodes and implements edges', async () => {
    await h.addFiles({
      'src/ports.ts': PORT,
      'src/fake.ts':
        "import type { SessionStore } from './ports';\nexport function makeStore() {\n  const s: SessionStore = { collectAllStats: () => [], list() { return []; } };\n  return s;\n}\n",
    });
    resolveReferences(h.q, h.root);
    const prop = h.sym('src/fake.ts', 'makeStore.collectAllStats');
    expect(prop.kind).toBe('property');
    expect(h.targets(prop.id, 'implements')).toEqual([h.sym('src/ports.ts', 'SessionStore.collectAllStats').id]);
    expect(h.targets(h.sym('src/fake.ts', 'makeStore.list').id, 'implements')).toEqual([h.sym('src/ports.ts', 'SessionStore.list').id]);
  });

  it('as unknown as T uses the last type, satisfies T and a typed return work too', async () => {
    await h.addFiles({
      'src/ports.ts': PORT,
      'src/a.ts': "import type { SessionStore } from './ports';\nexport const a = { collectAllStats: () => [] } as unknown as SessionStore;\n",
      'src/b.ts': "import type { SessionStore } from './ports';\nexport const b = { collectAllStats: () => [] } satisfies SessionStore;\n",
      'src/c.ts': "import type { SessionStore } from './ports';\nexport function mk(): SessionStore {\n  return { collectAllStats: () => [], list: () => [] };\n}\n",
    });
    resolveReferences(h.q, h.root);
    const member = h.sym('src/ports.ts', 'SessionStore.collectAllStats').id;
    expect(h.targets(h.sym('src/a.ts', 'collectAllStats').id, 'implements')).toEqual([member]);
    expect(h.targets(h.sym('src/b.ts', 'collectAllStats').id, 'implements')).toEqual([member]);
    expect(h.targets(h.sym('src/c.ts', 'mk.collectAllStats').id, 'implements')).toEqual([member]);
  });

  it('untyped literal produces no nodes', async () => {
    await h.addFiles({ 'src/u.ts': 'export function f() {\n  const x = { collectAllStats: () => [] };\n  return x;\n}\n' });
    expect(h.q.nodesInFile('src/u.ts').filter((n) => n.kind === 'property')).toEqual([]);
  });

  it('impact of the interface method includes the file with the literal', async () => {
    await h.addFiles({
      'src/ports.ts': PORT,
      'src/fake.ts': "import type { SessionStore } from './ports';\nexport function makeStore() {\n  const s: SessionStore = { collectAllStats: () => [], list: () => [] };\n  return s;\n}\n",
    });
    resolveReferences(h.q, h.root);
    const res = getImpact(h.q, h.sym('src/ports.ts', 'SessionStore.collectAllStats').id, { depth: 1 });
    expect(res?.files).toContain('src/fake.ts');
  });

  it('nested literal path matches nested interface member', async () => {
    await h.addFiles({
      'src/ports.ts': PORT,
      'src/bridge.ts':
        "import type { Bridge } from './ports';\nexport const bridge: Bridge = { ping: () => undefined, routines: { runNow: (id: string) => undefined } };\n",
    });
    resolveReferences(h.q, h.root);
    expect(h.targets(h.sym('src/bridge.ts', 'bridge.routines.runNow').id, 'implements')).toEqual([h.sym('src/ports.ts', 'Routines.runNow').id]);
    expect(h.targets(h.sym('src/bridge.ts', 'bridge.ping').id, 'implements')).toEqual([h.sym('src/ports.ts', 'Bridge.ping').id]);
  });

  it('ambiguous declared type gives no edge', async () => {
    await h.addFiles({
      'src/a.ts': 'export interface Both { go(): void; }\n',
      'src/b.ts': 'export interface Both { go(): void; }\n',
      'src/ports.ts': "export * from './a';\nexport * from './b';\n",
      'src/x.ts': "import type { Both } from './ports';\nexport const x: Both = { go: () => undefined };\n",
    });
    resolveReferences(h.q, h.root);
    expect(h.targets(h.sym('src/x.ts', 'x.go').id, 'implements')).toEqual([]);
  });

  it('a literal typed with a union gives no edge and no node', async () => {
    await h.addFiles({
      'src/ports.ts': PORT,
      'src/u.ts': "import type { SessionStore, Routines } from './ports';\nexport const u: SessionStore | Routines = { runNow: () => undefined } as SessionStore | Routines;\n",
    });
    expect(h.q.nodesInFile('src/u.ts').filter((n) => n.kind === 'property')).toEqual([]);
  });
});
