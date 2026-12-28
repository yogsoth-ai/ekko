# Ekko backend 开发完整 prompt

我们整个 ekko 的这轮工作包含 4 个 phase:

- [ ] ekko vscode extension 完整开发, 要求这个 extension MUST $ponytail.
- [ ] 4 个 command 开发, 要求开发过程也 MUST $ponytail.
- [ ] 2 个 skill 的开发, 要求 MUST 使用 $skill-creator.
- [ ] 在我指定的模拟环境模拟任务里, E2E 实测, 并判断是否需要 skill ablation.

一开始去 D:\lxxii-labs\ekko 里面 ```git init```. 后续的工作里要求你 MUST 按照 D:\lxxii-labs\gusion\skills\commit-conventions\SKILL.md 来工作.

要求你必须通过 superpowers skill 里的 writing-spec 和 writing-plans 将 spec 和 plan 写入 D:\lxxii-labs\ekko\docs\ 下 superpowers 的规范的位置里, 然后执行. 你在规划 spec 和 plan 的时候 MUST $ponytail, 做 skill 的时候 MUST $skill-creator. 我们这个 prompt 位于 D:\lxxii-labs\tmp\prompt.md, 你后续也合理添加进 docs/ 里面记录为原始 prompt 什么的. file name 都要用 en, superpowers 规范, 来写.

接下来是 4 个 Phase 的详细规划.

## ekko vscode extension 开发

参考之前的 ami, 类似这样的 javascript / typescript vscode extension, 我们将来成型后会 npm 发布, 目前只需要 git push 即可. 安装时 ```git clone``` 下来 ```npm link```.  
这个 extension 也是 global install 的就行.  

## ekko commands 开发

要求四个基础 command:

- `--list`: list 出当前 vscode workspace 下的所有 AI session terminal. 注意我们所有的 AI session terminal name 都将规范化为 `<name> (<agent type>)`, 如一个 codex 给自己命名 Sirelia 的话就是 `Sirelia (codex)`. 我们通过这样的括号里面是否有 `<agent type>` 来判断一个 terminal 是 AI session terminal 还是普通 powershell terminal. agent type 我们指定目前只有 "codex, cc, gemini, pi" 四种. 这个 agent type 应该被写入一个 json 文件里面方便添加和维护, 然后判断指令就是直接 load 这个 json 文件来判断. `--list` 的返回结果就是 `list[<name> (<agent type>)]`.
- `--name`: AI 给自己 session 所处的 vscode terminal 执行 terminal rename. MUST 符合 schema: `<name> (<agent type>)`, 其中 `<name>` 是 AI 给自己起的 name, AI 自己起名, 或者代号, 或者网名, 都可以. 要求只能是 EN, 不要 ZH; 可以是 JP 翻译成 EN. 然后可以有数字, 可以有符号, 大小写无所谓, 完全随便. 然后 `--name` 指令要能自动执行一次 `--list` 中的 列举所有 AI session terminal, 然后查重是否即将 rename 的 `<name>` 已经存在于这个 vscode workspace 当中. 如果存在, 就不 rename 并返回消息有重名并返回 `--list` 的执行结果. 使用方式为 `--name "<name>"` MUST 双引号 或者 单引号, 表示 `<name>`. 这个 name 的偏好我说早了, 是后续 skill 的事情.
- `--icon`: AI 给自己的 session 所在的 vscode terminal 执行 terminal change icon. `--icon list` 可以查看所有的可用, vscode terminal 提供的 icon, 返回为 `ilst[str]` 的形式. 然后 AI 只能从中选择一个自己喜欢的 icon, 使用方式为 `--icon "<icon>"` MUST 双引号 或者 单引号, 表示 `<icon>`. 这里给一个建议, 最好就是自己是什么 `<agent type>` 就用什么的 icon. 也就是 map: codex -> "openai", cc -> "claude", gemini -> "google-gemini", pi -> "getlens-provider-pi". 最好是就这样. 当然如果一个 AI 将来负责的内容比较特殊, 或者我人工要求了, 可以换用别的. 以及有些 AI session 我会人工手动设置 icon , 就自己不用改了. 这个事情很好判断, 我啥也没要求没说, 那就默认走这个流程就好, 否则压根不会用这个 `--icon`. 哦哦对了, 我上述说的这种额外偏好要求是后面进 skill 的, 我说早了.
- `--send`: agent A 向 agent B 发送一条消息用的. 也可以广发. 用法是 `--send "<message>" --to "<name>" "<name>" "<name>" ...`, MUST 双引号 或者 单引号. 也就是说, `--to` 后面可以接一个或多个 agent, 通过他们的 name 来指定, 不需要逗号.

对于 rename 的时候, 如果两个 session 同时 rename 为同一个 name, 这种情况我们暂不考虑, 当做不会发生这种情况就行.

然后这四条 command 使用的时候, 是 `> ekko --<command>` 这个样子的, 所以有个要求 `ekko` 需要能判断出目前执行指令的, terminal, 所处哪个 vscode workspace. 就是说, 一个 folder open 在 vscode 就是一个 workspace, 一个 folder 在 vscode 里 duplicate window 之后也是同一个 vscode workspace. 我们通过 vscode workspace 这个概念来划分当前工作的 project 防止影响到别的工作中的 project, 实现 ekko 运作过程中的 project-level 隔离.

## ekko skills 开发

我们提供两个 skill, 一个 `ekko-register` 一个 `ekko-messaging`.

- `ekko-register`: 首次启用的一个 AI, 用户会告诉他要执行 `ekko-register` 来给自己 `--name` 和 `--icon` 一下. 如果用户没有指定 name 和 icon ,那就自己按之前的要求来就行; 否则按用户给定的. 然后要求 `--name` 之前 `--list` 一下防止出现重名. 双重保险. 就是流程是: "1. list 2. name 3. icon".
- `ekko-messaging`: AI 之间交互用的 skill, 就是告诉 AI 如何使用 `--send` 的. 我们的 AI A --send--> AI B 这样的单程一次操作叫一次 `--send`, 我们这个 command 只管发不管收的. 对于 A --> B then B --> A 的一个 chat, 是 A 在用 `ekko-messaging` 发出消息后, B 接收并也用 `ekko-messaging` 来回复, 才是 chat. 这个事情要写进 skill 里面提醒接收方的 AI 用, 也提醒发出方的 AI ,我们的 send message 逻辑是这个样子的. 然后是本来应该输出给用户看的, 在 terminal 里的内容, 就可以适当省略了, 对于 AI 间交互的情况下, 用户不会看到这批 terminal 里的 output, 其他 AI 也看不到, 所以让这个 AI 自己看着办, 写进 skill 里面.

## ekko E2E test

我们一定要通过尽可能接近实际使用情景的方式来进行这个 E2E test. 我们只用 codex 和 pi 就行.

搞个 D:\lxxii-labs\ekko\test\ 作为测试环境, 跟外部记得隔离开. ```cd d:\\lxxii-labs\ekko\test\``` 进去, 总共 10 个 terminal 开起来, 5 个 codex 5 个 pi, 你自己想办法操作, 10 个后台的 powershell 也好 vscode terminal 也好, 反正你自己能全看到, 都能操作就行.

让他们 10 个 AI 都先 `ekko-register`, 你发送的 prompt MUST 用这个, 不允许增加额外内容: "执行 ekko-register", 这里 ekko-register 给他们 skill 具体的路径好让他们找到, 或者你想个办法隔离开我们的 D:\lxxii-labs\.codex 或者 D:\lxxii-labs\.pi 让 test 的 AI 和你环境隔离, 然后给他们加这两个 skill. 反正你自己想办法. 我们就是要看, 按照我的说话风格, 他们能否成功完成完整的 register 工作. "1. list 2. name 3. icon" 全要完成, 且正确, 才算合格.

随后我们要让他们 load `ekko-messaging`, 我们让 10 个 AI 在 test 环境里, 模拟一次完整的某种管理系统的开发流程. 注意我们俩知道这是模拟, 但他们收到的消息必须是真的, 10 个 AI 协作完成这次开发. 他们必须以为这个是真的 ,而且必须 ekko 协作. 我们才能知道 ekko 在实际环境里的效果如何. 让他们真的这么去工作 ,直到完成你布置的这个 某种管理系统的 dev 完全完成. 然后你来把握一下, 他们有没有在好好交流.

就是说, 我在考虑有没有必要进行 skill optimization, 就是通过 反复进行 5 次上述这样的操作, 每一轮根据这批 10 个 AI 的表现, 来判断, 两个 skill 是否有需要调整, 好让他们严格遵守的地方. **尤其注意一点, 不要在 skill 里随便限制 AI 的工作, 我们只是教他们如何使用 ekko, 绝对不能对于他们发送什么 message, 怎么发 message 怎么写 message 进行任何限制, 这种限制都是出于你自己的愚蠢想出来充满 negative bias 的东西. 所以这个 optimization 如果一轮下来效果还行, 千万不要擅自开始 optim, 一定要停下来汇报给我, 我来决策.**
