import os

def generate_tree_and_read_files(dir_path, output_file, prefix="", ignore_list=None, allowed_extensions=None):
    """
    递归地遍历目录，将目录结构和符合条件的文件内容写入输出文件。

    :param dir_path: 要遍历的目录路径
    :param output_file: 用于写入结果的文件对象
    :param prefix: 用于在树状图中表示层级的前缀字符串
    :param ignore_list: 一个包含要忽略的文件和目录名称的列表
    :param allowed_extensions: 一个只允许扫描的文件后缀名列表 (例如: ['.py', '.txt'])
    """
    # 如果 ignore_list 未提供，则初始化为空列表
    if ignore_list is None:
        ignore_list = []
        
    try:
        # 获取目录下所有文件和文件夹，并进行初步过滤
        items = [item for item in os.listdir(dir_path) if item not in ignore_list]
    except PermissionError:
        output_file.write(f"{prefix}└── [权限不足，无法访问]\n")
        return

    # --- 新增逻辑：根据后缀名过滤文件 ---
    filtered_items = []
    if allowed_extensions:
        for item in items:
            path = os.path.join(dir_path, item)
            # 保留所有目录，以及后缀名在允许列表中的文件
            if os.path.isdir(path) or (os.path.isfile(path) and any(item.endswith(ext) for ext in allowed_extensions)):
                filtered_items.append(item)
    else:
        # 如果没有指定后缀名，则保留所有项目
        filtered_items = items
    
    # 对过滤后的列表进行排序
    filtered_items.sort()
        
    pointers = ["├── "] * (len(filtered_items) - 1) + ["└── "]
    for pointer, item in zip(pointers, filtered_items):
        path = os.path.join(dir_path, item)

        # 写入目录或文件条目
        output_file.write(f"{prefix}{pointer}{item}\n")

        # 如果是目录，则进行递归
        if os.path.isdir(path):
            extension = "│   " if pointer == "├── " else "    "
            # 将忽略列表和后缀名列表传递给递归调用
            generate_tree_and_read_files(path, output_file, prefix + extension, ignore_list, allowed_extensions)
        # 如果是文件，则读取并写入内容
        elif os.path.isfile(path):
            extension = "│   " if pointer == "├── " else "    "
            try:
                # 以只读和UTF-8编码打开文件，忽略解码错误
                with open(path, 'r', encoding='utf-8', errors='ignore') as f:
                    content = f.read()
                    # 为文件内容添加边框和缩进，提高可读性
                    output_file.write(f"{prefix}{extension}┌─ [文件内容开始] ──────────\n")
                    for line in content.splitlines():
                        output_file.write(f"{prefix}{extension}│ {line}\n")
                    output_file.write(f"{prefix}{extension}└─ [文件内容结束] ──────────\n")
            except Exception as e:
                output_file.write(f"{prefix}{extension}[无法读取文件: {e}]\n")

def main():
    """
    主函数，设置起始目录、输出文件、忽略列表和目标文件后缀。
    """
    start_directory = "."  # "." 代表当前目录
    output_filename = "directory_listing_with_content.txt"
    
    # --- 新增：在这里指定你想要扫描的文件后缀名 ---
    # 如果列表为空或为 None，则会扫描所有文件
    target_extensions = [] 
    
    # 要忽略的文件和文件夹列表
    # 我们把输出文件本身也加进去，防止脚本运行时读取上一次生成的结果
    ignore_items = ["image.png",'__pycache__', '.gitignore', '.git', output_filename, 'node_modules', "package-lock.json",'DailyLog']
    
    abs_start_directory = os.path.abspath(start_directory)
    
    print(f"正在扫描目录: {abs_start_directory}")
    if target_extensions:
        print(f"将只扫描后缀为: {target_extensions} 的文件")
    print(f"将忽略以下项目: {ignore_items}")
    print(f"结果将保存到文件: {output_filename}")
    
    try:
        with open(output_filename, 'w', encoding='utf-8') as f:
            f.write(f"目录扫描报告: {abs_start_directory}\n")
            if target_extensions:
                f.write(f"指定文件后缀: {target_extensions}\n")
            f.write("=" * 50 + "\n\n")
            # 将忽略列表和后缀名列表传递给函数
            generate_tree_and_read_files(
                abs_start_directory, 
                f, 
                ignore_list=ignore_items, 
                allowed_extensions=target_extensions
            )
        print("扫描完成，文件已成功生成！")
    except Exception as e:
        print(f"在生成文件时发生错误: {e}")

if __name__ == "__main__":
    main()