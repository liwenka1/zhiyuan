import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

export interface SourceSymbol {
  name: string;
  kind: "function" | "method" | "class" | "variable";
  from: number;
}

// 不强制补解析大文件。只查看光标所在节点的祖先，后台解析完成后再更新。
export function sourceSymbol(state: EditorState): SourceSymbol | null {
  const cursor = syntaxTree(state).resolveInner(state.selection.main.head, 1).cursor();
  do {
    const node = cursor.node;
    let name: typeof node | null = null;
    let kind: SourceSymbol["kind"] = "function";
    switch (node.name) {
      case "ClassDeclaration":
        kind = "class";
        name = node.getChild("VariableDefinition");
        break;
      case "FunctionDeclaration":
        name = node.getChild("VariableDefinition");
        break;
      case "MethodDeclaration":
        kind = "method";
        name = node.getChild("PropertyDefinition");
        break;
      case "Property":
        kind = "method";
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
          kind = "method";
          name = parent.getChild("PropertyDefinition");
        }
        break;
      }
      case "ClassDefinition":
        kind = "class";
        name = node.getChild("VariableName");
        break;
      case "FunctionDefinition":
        if (node.parent?.parent?.name === "ClassDefinition") kind = "method";
        name = node.getChild("VariableName");
        break;
      case "FunctionDecl":
        name = node.getChild("DefName");
        break;
      case "MethodDecl":
        kind = "method";
        name = node.getChild("FieldName");
        break;
      case "FunctionItem":
        name = node.getChild("BoundIdentifier");
        break;
      // 只在变量声明的名字上显示变量。移动到初始化表达式或普通引用时仍显示外层函数。
      case "VariableDefinition":
      case "PropertyDefinition": {
        const parent = node.parent?.name;
        if (parent !== "VariableDeclaration" && parent !== "PropertyDeclaration") break;
        let equals = node.nextSibling;
        if (equals?.name === "TypeAnnotation") equals = equals.nextSibling;
        const value = equals?.name === "Equals" ? equals.nextSibling?.name : null;
        kind = "variable";
        if (value === "ArrowFunction" || value === "FunctionExpression") {
          kind = parent === "PropertyDeclaration" ? "method" : "function";
        }
        name = node;
        break;
      }
      case "VariableName":
        if (node.parent?.name === "AssignStatement" && !node.prevSibling) {
          name = node;
          kind = "variable";
        }
        break;
      case "DefName":
        if (node.parent?.name === "VarSpec" || node.parent?.name === "VarDecl") {
          name = node;
          kind = "variable";
        }
        break;
      case "BoundIdentifier":
        if (node.parent?.name === "LetDeclaration") {
          name = node;
          kind = "variable";
        }
        break;
    }
    if (name && name.to > name.from) {
      return { name: state.sliceDoc(name.from, name.to), kind, from: node.from };
    }
  } while (cursor.parent());
  return null;
}
