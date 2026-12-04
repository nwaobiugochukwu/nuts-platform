import type { CategoryResponseDto, CategoryStatus } from "@/api/dto/category";

export interface FlatAdminCategory {
  id: string;
  name: string;
  slug: string;
  path: string;
  depth: number;
  status: CategoryStatus;
  isActive: boolean;
  parentId?: string | null;
  parentName: string;
  fullPath: string;
  description?: string | null;
  imageUrl?: string | null;
  childrenCount: number;
  productCount: number;
  node: CategoryResponseDto;
}

/** The category tree as a flat list in display order, each row knowing its depth and its path. */
export function flattenTree(
  nodes: CategoryResponseDto[],
  parentName = "Root",
  ancestorPath = "",
  currentDepth = 0
): FlatAdminCategory[] {
  const result: FlatAdminCategory[] = [];
  for (const node of nodes) {
    const currentPath = ancestorPath ? `${ancestorPath} › ${node.name}` : node.name;
    const children = node.children || node.subCategories || [];
    result.push({
      id: node.id,
      name: node.name,
      slug: node.slug,
      path: node.path || node.slug,
      depth: currentDepth,
      status: node.status || (node.isActive ? "ACTIVE" : "INACTIVE"),
      isActive: node.isActive,
      parentId: node.parentId,
      parentName,
      fullPath: currentPath,
      description: node.description,
      imageUrl: node.imageUrl,
      childrenCount: children.length,
      productCount: node.productCount ?? 0,
      node,
    });
    if (children.length > 0) {
      result.push(
        ...flattenTree(children, node.name, currentPath, currentDepth + 1)
      );
    }
  }
  return result;
}
