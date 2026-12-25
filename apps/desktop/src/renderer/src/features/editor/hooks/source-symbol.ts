import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

// 不强制补解析大文件。只查看光标所在节点的祖先，后台解析完成后再更新。
export function sourceSymbol(state: EditorState) {
  const cursor = syntaxTree(state).resolveInner(state.selection.main.head, 1).cursor();
  do {
    const node = cursor.node;
    let name;
    switch (node.name) {
      case "ClassDeclaration":
      case "FunctionDeclaration":
        name = node.getChild("VariableDefinition");
        break;
      case "MethodDeclaration":
        name = node.getChild("PropertyDefinition");
        break;
      case "Property":
        if (node.getChild("ParamList")) name = node.getChild("PropertyDefinition");
        break;
      case "FunctionExpression":
      case "ArrowFunction": {
        name = node.getChild("VariableDefinition");
        if (name) break;
        const parent = node.parent;
        if (parent?.name === "VariableDeclaration") {
          // const a = 1, run: Fn = () => ... 取本次赋值左侧的变量。
          name = node.prevSibling;
          while (name && name.name !== "," && name.name !== "VariableDefinition") name = name.prevSibling;
          if (name?.name !== "VariableDefinition") name = null;
        } else if (parent?.name === "Property" || parent?.name === "PropertyDeclaration") {
          name = parent.getChild("PropertyDefinition");
        }
        break;
      }
      case "ClassDefinition":
      case "FunctionDefinition":
        name = node.getChild("VariableName");
        break;
      case "FunctionDecl":
        name = node.getChild("DefName");
        break;
      case "MethodDecl":
        name = node.getChild("FieldName");
        break;
      case "FunctionItem":
        name = node.getChild("BoundIdentifier");
        break;
    }
    if (name && name.to > name.from) {
      return { name: state.sliceDoc(name.from, name.to), from: node.from };
    }
  } while (cursor.parent());
  return null;
}
